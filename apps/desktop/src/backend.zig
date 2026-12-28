//! The backend of Justus as a child process: its storage folder and lock, starting it and reading its handoff.
//! Shared by the window (`main.zig`) and the commands (`command.zig`), so nothing here needs a window.

const std = @import("std");
const Io = std.Io;
const builtin = @import("builtin");
const posix = std.posix;

const handoff_timeout_ms = 20_000;
const handoff_max_bytes = 4096;
pub const shutdown_grace_ms = 5_000;
pub const shutdown_poll_ms = 50;
const origin_prefix = "http://127.0.0.1:";
/// Fixed so the page origin (and its localStorage) survives restarts; outside
/// the macOS (49152+) and Linux (32768-60999) ephemeral ranges.
pub const preferred_port: u16 = 29417;

pub const Handoff = struct {
    origin: []const u8,
    bootstrap: []const u8,
};

pub const Options = struct {
    /// Directory holding `bare`, `desktop.bundle` and `WebAssets/`.
    resources: []const u8,
    /// Durable app data: the lock, `backend.log`, `cache/` and the backend's
    /// own state.
    storage: []const u8,
    /// The person's Downloads folder, for photos they save from Justus. Empty
    /// without a home folder.
    downloads: []const u8,
    debug: bool,
    /// What to do instead of opening the window, such as `status --json`. Empty to open it.
    words: []const []const u8,
    /// How the person typed this program.
    program: []const u8,
};

/// Says on the terminal why Justus does not go on. `main` adds nothing to it.
pub fn refuse(io: Io, comptime format: []const u8, args: anytype) (error{Refused} || Io.File.Writer.Error) {
    var buffer: [256]u8 = undefined;
    var writer = Io.File.stderr().writerStreaming(io, &buffer);
    writer.interface.print(format ++ "\n", args) catch {};
    writer.interface.flush() catch {};
    return error.Refused;
}

/// Each start makes the lock before anything else, and so did every version before this one.
const lock_name = "justus.lock";

/// Whether the folder is in use for something that is not Justus. Nobody but its user can open the folder of
/// Justus, and starting over deletes in it: neither may happen to a folder with other things in it.
fn holdsOtherThings(io: Io, storage: []const u8) !bool {
    const dir = Io.Dir.cwd().openDir(io, storage, .{ .iterate = true }) catch |err| switch (err) {
        error.FileNotFound => return false,
        else => return err,
    };
    defer dir.close(io);
    var holds_others = false;
    var entries = dir.iterate();
    while (try entries.next(io)) |entry| {
        // The second is for a folder that was copied, or tidied up, without its lock.
        for ([_][]const u8{ lock_name, "justus.json" }) |ours| {
            if (std.mem.eql(u8, entry.name, ours)) return false;
        }
        // macOS puts it in every folder that was looked at.
        if (!std.mem.eql(u8, entry.name, ".DS_Store")) holds_others = true;
    }
    return holds_others;
}

/// The storage folder, with what the backend needs in it.
pub fn openStorage(io: Io, opts: Options) !Io.Dir {
    if (try holdsOtherThings(io, opts.storage)) {
        return refuse(io, "There are other things in {s}. Choose an empty folder for Justus, or a new one.", .{opts.storage});
    }
    // Unlike the mobile hosts there is no app sandbox: keep the app's data
    // user-only, also when the dir already existed.
    const dir = try Io.Dir.cwd().createDirPathOpen(io, opts.storage, .{ .permissions = .fromMode(0o700) });
    errdefer dir.close(io);
    // By path: on Linux the dir handle is O_PATH, which fchmod rejects (EBADF).
    try Io.Dir.cwd().setFilePermissions(io, opts.storage, .fromMode(0o700), .{});
    // The lock first: with it, this is a folder of Justus, also when this start ends right here.
    const lock = try openLock(io, dir);
    lock.close(io);
    try dir.createDirPath(io, "cache");
    return dir;
}

/// One instance per storage dir. The flock follows the open file into the
/// backend (it is inherited), so it is held until both processes are gone and
/// a relaunch can never race a backend that is still shutting down.
pub fn openLock(io: Io, storage_dir: Io.Dir) !Io.File {
    return storage_dir.createFile(io, lock_name, .{ .truncate = false });
}

/// Whether a Justus has the folder open, also one that does not answer.
pub fn isInUse(io: Io, storage: []const u8) bool {
    const dir = Io.Dir.cwd().openDir(io, storage, .{}) catch return false;
    defer dir.close(io);
    const lock = dir.openFile(io, lock_name, .{}) catch return false;
    defer lock.close(io);
    const is_free = lock.tryLock(io, .shared) catch return false;
    return !is_free;
}

pub const SocketUse = enum {
    ask,
    /// Only for who holds the lock of the storage folder: two at once could make a folder each.
    listen,
};

/// Where the backend listens for commands when the storage folder cannot hold a socket: the disk has none, as
/// exFAT, or the path is too long. Not in a runtime folder that a variable names: a second terminal, over SSH for
/// one, need not have the variable. Null when there is no such place, or nobody listened there yet.
///
/// Anybody can make a folder in /tmp. A name that can be known before would let them make it first, and so keep
/// Justus out: the end of the name is random, and who asks looks for the folder that is this user's.
pub fn otherSocket(io: Io, a: std.mem.Allocator, storage: []const u8, use: SocketUse) ?[]const u8 {
    const real = Io.Dir.cwd().realPathFileAlloc(io, storage, a) catch return null;
    var digest: [std.crypto.hash.sha2.Sha256.digest_length]u8 = undefined;
    std.crypto.hash.sha2.Sha256.hash(real, &digest, .{});
    const prefix = std.fmt.allocPrint(a, "justus-{x}-", .{digest[0..8]}) catch return null;
    const dir = findSocketFolder(io, a, prefix) orelse switch (use) {
        .ask => return null,
        .listen => makeSocketFolder(io, a, prefix) orelse return null,
    };
    return std.fmt.allocPrint(a, "{s}/command.sock", .{dir}) catch null;
}

fn findSocketFolder(io: Io, a: std.mem.Allocator, prefix: []const u8) ?[:0]const u8 {
    const tmp = Io.Dir.openDirAbsolute(io, "/tmp", .{ .iterate = true }) catch return null;
    defer tmp.close(io);
    var entries = tmp.iterate();
    while (entries.next(io) catch return null) |entry| {
        if (!std.mem.startsWith(u8, entry.name, prefix)) continue;
        const path = std.fmt.allocPrintSentinel(a, "/tmp/{s}", .{entry.name}, 0) catch return null;
        // A stranger's would let them answer for Justus.
        if (isOnlyOurs(path)) return path;
    }
    return null;
}

fn makeSocketFolder(io: Io, a: std.mem.Allocator, prefix: []const u8) ?[:0]const u8 {
    var random: [8]u8 = undefined;
    io.random(&random);
    const path = std.fmt.allocPrintSentinel(a, "/tmp/{s}{x}", .{ prefix, &random }, 0) catch return null;
    _ = std.c.mkdir(path, 0o700);
    return if (isOnlyOurs(path)) path else null;
}

/// A folder, not a link to one, that this user owns and nobody else can open.
fn isOnlyOurs(path: [:0]const u8) bool {
    var uid: posix.uid_t = undefined;
    var mode: u32 = undefined;
    if (builtin.os.tag == .linux) {
        const linux = std.os.linux;
        var stat: linux.Statx = undefined;
        const wanted: linux.STATX = .{ .TYPE = true, .MODE = true, .UID = true };
        if (linux.errno(linux.statx(linux.AT.FDCWD, path, linux.AT.SYMLINK_NOFOLLOW, wanted, &stat)) != .SUCCESS) return false;
        uid = stat.uid;
        mode = stat.mode;
    } else {
        var stat: std.c.Stat = undefined;
        if (std.c.fstatat(std.c.AT.FDCWD, path, &stat, std.c.AT.SYMLINK_NOFOLLOW) != 0) return false;
        uid = stat.uid;
        mode = stat.mode;
    }
    return uid == std.c.geteuid() and mode == posix.S.IFDIR | 0o700;
}

/// What every start of the backend needs.
pub const Launch = struct {
    opts: Options,
    storage_dir: Io.Dir,
    lock: Io.File,
    /// Read end of the backend's stdin. One pipe for every start, so closing
    /// the write end stops whichever backend is running.
    stdin: Io.File,
    /// False for `justus start`.
    has_window: bool,
};

pub const Backend = struct {
    child: std.process.Child,
    /// The running child, for the UI thread. It is only read once the window
    /// has been closed, and no new backend is started after that.
    pid: std.atomic.Value(posix.pid_t),
    /// The port it was told to listen on; 0 for any free one.
    port: u16,
    /// Read end of the handoff pipe.
    handoff: posix.fd_t,
    /// Set by the supervisor once the child is reaped.
    exited: std.atomic.Value(bool) = .init(false),
};

/// A pipe whose ends stay out of anything this process execs, unless passed on.
pub fn openPipe(fds: *[2]posix.fd_t) bool {
    if (std.c.pipe(fds) != 0) return false;
    for (fds) |fd| _ = std.c.fcntl(fd, posix.F.SETFD, @as(c_int, posix.FD_CLOEXEC));
    return true;
}

/// `port` when it is free on 127.0.0.1, else 0 (the backend picks any free one).
pub fn pickPort(port: u16) u16 {
    const fd = std.c.socket(std.c.AF.INET, std.c.SOCK.STREAM, 0);
    if (fd < 0) return 0;
    defer _ = std.c.close(fd);
    // The backend's listener sets SO_REUSEADDR; without it here, a port left
    // in TIME_WAIT by the previous run would read as taken.
    const one: c_int = 1;
    _ = std.c.setsockopt(fd, std.c.SOL.SOCKET, std.c.SO.REUSEADDR, &one, @sizeOf(c_int));
    var addr: std.c.sockaddr.in = .{
        .family = std.c.AF.INET,
        .port = std.mem.nativeToBig(u16, port),
        .addr = std.mem.nativeToBig(u32, 0x7f000001),
    };
    if (std.c.bind(fd, @ptrCast(&addr), @sizeOf(std.c.sockaddr.in)) != 0) return 0;
    return port;
}

pub fn spawnBackend(io: Io, arena: std.mem.Allocator, launch: Launch, port: u16) !Backend {
    const opts = launch.opts;
    if (port == 0) std.log.warn("port {d} is in use; starting on a random port (settings saved in the page will not carry over)", .{preferred_port});
    var fds: [2]posix.fd_t = undefined;
    // Only the write end crosses into the backend, through `inherit_files`.
    if (!openPipe(&fds)) return error.PipeFailed;
    errdefer _ = std.c.close(fds[0]);
    // Ours closes right after the spawn so EOF on the read end means the
    // backend is gone.
    defer _ = std.c.close(fds[1]);
    const handoff_write: Io.File = .{ .handle = fds[1], .flags = .{ .nonblocking = false } };

    const log = try launch.storage_dir.createFile(io, "backend.log", .{});
    defer log.close(io);
    const output: std.process.SpawnOptions.StdIo = if (opts.debug) .inherit else .{ .file = log };

    const child = try std.process.spawn(io, .{
        .argv = &.{
            try std.fs.path.join(arena, &.{ opts.resources, "bare" }),
            "desktop.bundle",
            try std.fmt.allocPrint(arena, "webassets={s}", .{try std.fs.path.join(arena, &.{ opts.resources, "WebAssets" })}),
            try std.fmt.allocPrint(arena, "storage={s}", .{opts.storage}),
            try std.fmt.allocPrint(arena, "cache={s}", .{try std.fs.path.join(arena, &.{ opts.storage, "cache" })}),
            "auth=on",
            // A computer has no mobile data: albums kept in full download with no album open.
            "network=unmetered",
            if (launch.has_window) "window=on" else "window=off",
            try std.fmt.allocPrint(arena, "downloads={s}", .{opts.downloads}),
            try std.fmt.allocPrint(arena, "socket={s}", .{otherSocket(io, arena, opts.storage, .listen) orelse ""}),
            try std.fmt.allocPrint(arena, "port={d}", .{port}),
            try std.fmt.allocPrint(arena, "handoff={d}", .{fds[1]}),
        },
        // The packed bundle resolves its offloaded addons relative to itself.
        .cwd = .{ .path = opts.resources },
        .stdin = .{ .file = launch.stdin },
        .stdout = output,
        .stderr = output,
        .inherit_files = &.{ handoff_write, launch.lock },
        // Ctrl+C in a terminal goes to this process alone. The backend then ends by itself, as its stdin
        // closes, instead of in the middle of what it saves.
        .pgid = if (launch.has_window) null else 0,
    });
    return .{ .child = child, .pid = .init(child.id.?), .port = port, .handoff = fds[0] };
}

/// The backend's handoff. A backend that lost its port to another program
/// between `pickPort` and its own bind (two windows opened at once) is started
/// once more, on any free port.
pub fn awaitHandoff(io: Io, a: std.mem.Allocator, backend: *Backend, launch: Launch, closing: *const std.atomic.Value(bool)) !Handoff {
    if (takeHandoff(io, a, backend)) |handoff| {
        return handoff;
    } else |err| {
        const lost_port = err == error.BackendExited and backend.port != 0 and pickPort(backend.port) == 0;
        if (!lost_port or closing.load(.seq_cst)) return err;
    }
    // Reaped first: two backends must never have the storage open.
    posix.kill(backend.child.id.?, .KILL) catch {};
    _ = try backend.child.wait(io);
    const again = try spawnBackend(io, a, launch, 0);
    backend.child = again.child;
    backend.pid.store(again.pid.raw, .seq_cst);
    backend.port = again.port;
    backend.handoff = again.handoff;
    return takeHandoff(io, a, backend);
}

fn takeHandoff(io: Io, a: std.mem.Allocator, backend: *Backend) !Handoff {
    defer _ = std.c.close(backend.handoff);
    return readHandoff(io, a, backend.handoff, handoff_timeout_ms);
}

/// macOS: `~/Library/Application Support/Justus`. Linux: `$XDG_DATA_HOME/justus`
/// (absolute values only, per the XDG spec), else `~/.local/share/justus`.
fn defaultStorage(init: std.process.Init, arena: std.mem.Allocator) ![]const u8 {
    if (builtin.os.tag != .macos) {
        if (init.environ_map.get("XDG_DATA_HOME")) |xdg| {
            if (std.fs.path.isAbsolute(xdg)) return std.fs.path.join(arena, &.{ xdg, "justus" });
        }
    }
    const home = init.environ_map.get("HOME") orelse {
        return refuse(init.io, "Justus has no home folder to save in. Name a folder: --storage <folder>", .{});
    };
    return switch (builtin.os.tag) {
        .macos => std.fs.path.join(arena, &.{ home, "Library", "Application Support", "Justus" }),
        else => std.fs.path.join(arena, &.{ home, ".local", "share", "justus" }),
    };
}

/// The folder that a Linux desktop calls Downloads, as its `user-dirs.dirs` has it. Null when that names none.
fn downloadsIn(arena: std.mem.Allocator, home: []const u8, user_dirs: []const u8) !?[]const u8 {
    var found: ?[]const u8 = null;
    var lines = std.mem.tokenizeScalar(u8, user_dirs, '\n');
    while (lines.next()) |line| {
        const value = std.mem.cutPrefix(u8, std.mem.trim(u8, line, " \t\r"), "XDG_DOWNLOAD_DIR=\"") orelse continue;
        const quoted = std.mem.cutSuffix(u8, value, "\"") orelse continue;
        const path = try std.mem.replaceOwned(u8, arena, quoted, "\\", "");
        const in_home = std.mem.cutPrefix(u8, path, "$HOME/");
        // The home folder itself stands for "no such folder".
        const is_none = std.mem.eql(u8, path, "$HOME") or (in_home != null and in_home.?.len == 0);
        found = if (is_none) null else if (in_home) |rest| try std.fs.path.join(arena, &.{ home, rest }) else if (std.fs.path.isAbsolute(path)) path else null;
    }
    return found;
}

fn downloadsFolder(init: std.process.Init, arena: std.mem.Allocator) ![]const u8 {
    const home = init.environ_map.get("HOME") orelse return "";
    const usual = try std.fs.path.join(arena, &.{ home, "Downloads" });
    if (builtin.os.tag == .macos) return usual;
    const own_config = try std.fs.path.join(arena, &.{ home, ".config" });
    const named = init.environ_map.get("XDG_CONFIG_HOME") orelse own_config;
    const config = if (std.fs.path.isAbsolute(named)) named else own_config;
    const file = try std.fs.path.join(arena, &.{ config, "user-dirs.dirs" });
    const user_dirs = Io.Dir.cwd().readFileAlloc(init.io, file, arena, .limited(64 * 1024)) catch return usual;
    return try downloadsIn(arena, home, user_dirs) orelse usual;
}

/// Answered without a folder, so also where there is none.
fn asksAboutProgram(words: []const []const u8) bool {
    if (words.len == 0) return false;
    for ([_][]const u8{ "help", "--help", "-h", "--version" }) |word| {
        if (std.mem.eql(u8, words[0], word)) return true;
    }
    return false;
}

/// `--resources <dir>` / `--storage <dir>` (or `--flag=value`) / `--debug`, then the words of a command.
/// Defaults suit an `.app` bundle: resources next to `Contents/MacOS`, storage
/// in Application Support. Arguments macOS itself may pass (`-psn_*`,
/// `-NS<Key> <value>`, `-Apple<Key> <value>`) are skipped.
pub fn resolveOptions(init: std.process.Init, arena: std.mem.Allocator) !Options {
    const args = try init.minimal.args.toSlice(arena);
    var resources: ?[]const u8 = null;
    var storage: ?[]const u8 = null;
    var debug = false;
    var words: std.ArrayList([]const u8) = .empty;

    var i: usize = 1;
    while (i < args.len) : (i += 1) {
        const arg: []const u8 = args[i];
        if (std.mem.startsWith(u8, arg, "-psn_")) continue;
        if (std.mem.startsWith(u8, arg, "-NS") or std.mem.startsWith(u8, arg, "-Apple")) {
            i += 1;
            continue;
        }
        if (std.mem.eql(u8, arg, "--debug")) {
            debug = true;
            continue;
        }
        const eq = std.mem.indexOfScalar(u8, arg, '=');
        const name = arg[0 .. eq orelse arg.len];
        const slot: *?[]const u8 = if (std.mem.eql(u8, name, "--resources"))
            &resources
        else if (std.mem.eql(u8, name, "--storage"))
            &storage
        else {
            try words.append(arena, arg);
            continue;
        };
        if (eq) |at| {
            slot.* = arg[at + 1 ..];
        } else {
            i += 1;
            slot.* = if (i < args.len) args[i] else "";
        }
        // Also `--storage "$DIR"` without a DIR: that must not become the folder the terminal is in.
        if (slot.*.?.len == 0) return refuse(init.io, "{s} needs a folder.", .{name});
    }

    if (resources == null) {
        const exe_dir = try std.process.executableDirPathAlloc(init.io, arena);
        // `.app`: Contents/MacOS/justus next to Contents/Resources.
        // Linux tarball: bin/justus next to resources/.
        const res_dir = if (builtin.os.tag == .macos) "Resources" else "resources";
        resources = try std.fs.path.resolve(arena, &.{ exe_dir, "..", res_dir });
    }
    if (storage == null) {
        storage = if (asksAboutProgram(words.items)) "" else try defaultStorage(init, arena);
    }
    // The child runs with its own cwd, so everything handed to it is absolute.
    const cwd = try std.process.currentPathAlloc(init.io, arena);
    return .{
        .resources = try std.fs.path.resolve(arena, &.{ cwd, resources.? }),
        .storage = try std.fs.path.resolve(arena, &.{ cwd, storage.? }),
        .downloads = try downloadsFolder(init, arena),
        .debug = debug,
        .words = words.items,
        .program = args[0],
    };
}

/// Reads the backend's one-line JSON handoff from the pipe. EOF before a full
/// line means the backend exited (or closed the pipe) without handing off.
fn readHandoff(io: Io, a: std.mem.Allocator, fd: posix.fd_t, timeout_ms: i64) !Handoff {
    var buf: [handoff_max_bytes]u8 = undefined;
    var len: usize = 0;
    const start = Io.Clock.awake.now(io);
    while (true) {
        if (std.mem.indexOfScalar(u8, buf[0..len], '\n')) |end| {
            return parseHandoff(a, buf[0..end]);
        }
        if (len == buf.len) return error.HandoffTooLong;
        const remaining = timeout_ms - start.untilNow(io, .awake).toMilliseconds();
        if (remaining <= 0) return error.HandoffTimeout;
        var pfd = [_]posix.pollfd{.{ .fd = fd, .events = posix.POLL.IN, .revents = 0 }};
        if (try posix.poll(&pfd, @intCast(remaining)) == 0) return error.HandoffTimeout;
        const n = try posix.read(fd, buf[len..]);
        if (n == 0) return error.BackendExited;
        len += n;
    }
}

fn parseHandoff(a: std.mem.Allocator, bytes: []const u8) !Handoff {
    // `alloc_always`: callers pass a transient read buffer, and the strings
    // must not point into it.
    const parsed = try std.json.parseFromSliceLeaky(Handoff, a, bytes, .{
        .ignore_unknown_fields = true,
        .allocate = .alloc_always,
    });
    // Loopback only, and digits only after the prefix, so it is also safe to
    // embed in the bootstrap script.
    if (!std.mem.startsWith(u8, parsed.origin, origin_prefix)) return error.UnexpectedOrigin;
    const port = parsed.origin[origin_prefix.len..];
    if (port.len == 0) return error.UnexpectedOrigin;
    for (port) |c| if (!std.ascii.isDigit(c)) return error.UnexpectedOrigin;
    return parsed;
}

fn testFolder(tmp: std.testing.TmpDir) ![:0]u8 {
    return tmp.dir.realPathFileAlloc(std.testing.io, ".", std.testing.allocator);
}

fn testOptions(storage: []const u8) Options {
    return .{ .resources = "", .storage = storage, .downloads = "", .debug = false, .words = &.{}, .program = "justus" };
}

fn modeOf(dir: Io.Dir) !posix.mode_t {
    return (try dir.stat(std.testing.io)).permissions.toMode() & 0o7777;
}

test "a folder with other things in it is refused, and stays as it was" {
    const io = std.testing.io;
    var tmp = std.testing.tmpDir(.{ .iterate = true });
    defer tmp.cleanup();
    const storage = try testFolder(tmp);
    defer std.testing.allocator.free(storage);
    try tmp.dir.writeFile(io, .{ .sub_path = "holiday.txt", .data = "mine" });
    try Io.Dir.cwd().setFilePermissions(io, storage, .fromMode(0o775), .{});

    try std.testing.expectError(error.Refused, openStorage(io, testOptions(storage)));

    try std.testing.expectEqual(0o775, try modeOf(tmp.dir));
    try std.testing.expectError(error.FileNotFound, tmp.dir.access(io, "cache", .{}));
    try std.testing.expectError(error.FileNotFound, tmp.dir.access(io, lock_name, .{}));
}

test "an empty folder is taken, and so is one that Justus made before" {
    const io = std.testing.io;
    for ([_][]const []const u8{ &.{}, &.{".DS_Store"}, &.{ lock_name, "holiday.txt" }, &.{ "justus.json", "seen.json" } }) |names| {
        var tmp = std.testing.tmpDir(.{ .iterate = true });
        defer tmp.cleanup();
        const storage = try testFolder(tmp);
        defer std.testing.allocator.free(storage);
        for (names) |name| try tmp.dir.writeFile(io, .{ .sub_path = name, .data = "" });
        // Twice: the second start finds what the first one made.
        for (0..2) |_| {
            const dir = try openStorage(io, testOptions(storage));
            dir.close(io);
        }
        try std.testing.expectEqual(0o700, try modeOf(tmp.dir));
        try tmp.dir.access(io, "cache", .{});
    }
}

test "the other socket is found again, and a folder that is not only ours does not take its place" {
    const io = std.testing.io;
    var arena: std.heap.ArenaAllocator = .init(std.testing.allocator);
    defer arena.deinit();
    const a = arena.allocator();
    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    const storage = try testFolder(tmp);
    defer std.testing.allocator.free(storage);
    try std.testing.expect(otherSocket(io, a, storage, .ask) == null);

    const first = otherSocket(io, a, storage, .listen).?;
    const first_dir = std.fs.path.dirname(first).?;
    defer Io.Dir.cwd().deleteTree(io, first_dir) catch {};
    try std.testing.expectEqualStrings(first, otherSocket(io, a, storage, .ask).?);
    try std.testing.expectEqualStrings(first, otherSocket(io, a, storage, .listen).?);

    try Io.Dir.cwd().setFilePermissions(io, first_dir, .fromMode(0o755), .{});
    try std.testing.expect(otherSocket(io, a, storage, .ask) == null);
    const second = otherSocket(io, a, storage, .listen).?;
    defer Io.Dir.cwd().deleteTree(io, std.fs.path.dirname(second).?) catch {};
    try std.testing.expect(!std.mem.eql(u8, first, second));
    try std.testing.expectEqualStrings(second, otherSocket(io, a, storage, .ask).?);
}

test "a folder is in use for as long as a Justus holds its lock" {
    const io = std.testing.io;
    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    const storage = try testFolder(tmp);
    defer std.testing.allocator.free(storage);
    try std.testing.expect(!isInUse(io, storage));
    const lock = try openLock(io, tmp.dir);
    try std.testing.expect(!isInUse(io, storage));
    try std.testing.expect(try lock.tryLock(io, .exclusive));
    try std.testing.expect(isInUse(io, storage));
    lock.close(io);
    try std.testing.expect(!isInUse(io, storage));
}

test "only a folder that nobody else can open may hold the other socket" {
    const io = std.testing.io;
    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    const folder = try testFolder(tmp);
    defer std.testing.allocator.free(folder);
    try Io.Dir.cwd().setFilePermissions(io, folder, .fromMode(0o700), .{});
    try std.testing.expect(isOnlyOurs(folder));
    try Io.Dir.cwd().setFilePermissions(io, folder, .fromMode(0o750), .{});
    try std.testing.expect(!isOnlyOurs(folder));
    try Io.Dir.cwd().setFilePermissions(io, folder, .fromMode(0o700), .{});
    try tmp.dir.symLink(io, folder, "link", .{});
    const link = try std.fs.path.joinZ(std.testing.allocator, &.{ folder, "link" });
    defer std.testing.allocator.free(link);
    try std.testing.expect(!isOnlyOurs(link));
    try std.testing.expect(!isOnlyOurs("/nowhere/at/all"));
}

test "Downloads is the folder the desktop calls so" {
    var arena: std.heap.ArenaAllocator = .init(std.testing.allocator);
    defer arena.deinit();
    const cases = [_]struct { []const u8, ?[]const u8 }{
        .{ "# made by xdg-user-dirs-update\nXDG_DESKTOP_DIR=\"$HOME/Bureau\"\nXDG_DOWNLOAD_DIR=\"$HOME/Téléchargements\"\n", "/home/ada/Téléchargements" },
        .{ "XDG_DOWNLOAD_DIR=\"/mnt/big/in \\$ here\"", "/mnt/big/in $ here" },
        .{ "XDG_DOWNLOAD_DIR=\"$HOME/\"", null },
        .{ "XDG_DOWNLOAD_DIR=\"$HOME\"", null },
        .{ "XDG_DOWNLOAD_DIR=\"elsewhere\"", null },
        .{ "XDG_DOWNLOAD_DIR=\"", null },
        .{ "", null },
    };
    for (cases) |case| {
        const found = try downloadsIn(arena.allocator(), "/home/ada", case[0]);
        try std.testing.expectEqualDeep(case[1], found);
    }
}

test "pickPort falls back to 0 when the port is taken" {
    const fd = std.c.socket(std.c.AF.INET, std.c.SOCK.STREAM, 0);
    try std.testing.expect(fd >= 0);
    var addr: std.c.sockaddr.in = .{
        .family = std.c.AF.INET,
        .port = 0,
        .addr = std.mem.nativeToBig(u32, 0x7f000001),
    };
    try std.testing.expectEqual(0, std.c.bind(fd, @ptrCast(&addr), @sizeOf(std.c.sockaddr.in)));
    try std.testing.expectEqual(0, std.c.listen(fd, 1));
    var len: std.c.socklen_t = @sizeOf(std.c.sockaddr.in);
    try std.testing.expectEqual(0, std.c.getsockname(fd, @ptrCast(&addr), &len));
    const p = std.mem.bigToNative(u16, addr.port);
    try std.testing.expectEqual(@as(u16, 0), pickPort(p));
    _ = std.c.close(fd);
    try std.testing.expectEqual(p, pickPort(p));
}

test "parseHandoff reads origin and bootstrap, ignores the rest" {
    var arena: std.heap.ArenaAllocator = .init(std.testing.allocator);
    defer arena.deinit();
    const h = try parseHandoff(arena.allocator(),
        \\{"origin":"http://127.0.0.1:49233","port":49233,"bootstrap":"abc-_9"}
    );
    try std.testing.expectEqualStrings("http://127.0.0.1:49233", h.origin);
    try std.testing.expectEqualStrings("abc-_9", h.bootstrap);
}

test "parseHandoff rejects a non-loopback or odd origin" {
    var arena: std.heap.ArenaAllocator = .init(std.testing.allocator);
    defer arena.deinit();
    for ([_][]const u8{
        \\{"origin":"http://evil.example","bootstrap":"x"}
        ,
        \\{"origin":"http://127.0.0.1:80\"x","bootstrap":"x"}
        ,
        \\{"origin":"http://127.0.0.1:","bootstrap":"x"}
    }) |json| try std.testing.expectError(error.UnexpectedOrigin, parseHandoff(arena.allocator(), json));
}

test "readHandoff reads one line, and reports EOF as the backend exiting" {
    var arena: std.heap.ArenaAllocator = .init(std.testing.allocator);
    defer arena.deinit();
    const io = std.testing.io;

    var fds: [2]posix.fd_t = undefined;
    try std.testing.expectEqual(0, std.c.pipe(&fds));
    defer _ = std.c.close(fds[0]);
    const line = "{\"origin\":\"http://127.0.0.1:5\",\"bootstrap\":\"n\"}\n";
    try std.testing.expectEqual(@as(isize, line.len), std.c.write(fds[1], line.ptr, line.len));
    _ = std.c.close(fds[1]);
    const h = try readHandoff(io, arena.allocator(), fds[0], 1_000);
    // Clobber the stack the read buffer lived on; the result must not alias it.
    var clobber: [handoff_max_bytes]u8 = undefined;
    @memset(&clobber, 'x');
    std.mem.doNotOptimizeAway(&clobber);
    try std.testing.expectEqualStrings("http://127.0.0.1:5", h.origin);
    try std.testing.expectEqualStrings("n", h.bootstrap);

    var eof: [2]posix.fd_t = undefined;
    try std.testing.expectEqual(0, std.c.pipe(&eof));
    defer _ = std.c.close(eof[0]);
    _ = std.c.close(eof[1]);
    try std.testing.expectError(error.BackendExited, readHandoff(io, arena.allocator(), eof[0], 1_000));
}

test "readHandoff times out on a silent backend" {
    var arena: std.heap.ArenaAllocator = .init(std.testing.allocator);
    defer arena.deinit();
    var fds: [2]posix.fd_t = undefined;
    try std.testing.expectEqual(0, std.c.pipe(&fds));
    defer _ = std.c.close(fds[0]);
    defer _ = std.c.close(fds[1]);
    try std.testing.expectError(error.HandoffTimeout, readHandoff(std.testing.io, arena.allocator(), fds[0], 50));
}
