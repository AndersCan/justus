//! `justus` in a terminal. `start` keeps a backend running without a window. The other commands are answered by
//! the Justus that runs, over a socket in its storage folder: this file sends the words and prints what comes back
//! (apps/backend/src/command-line).

const std = @import("std");
const Io = std.Io;
const posix = std.posix;
const sidecar = @import("backend.zig");
const version = @import("build_options").version;
const Options = sidecar.Options;

const usage =
    \\Justus saves your phone's albums on this computer.
    \\
    \\  {s}           Open Justus
    \\  {s} start     Run Justus without a window, until you press Ctrl+C
    \\  {s} pair      Add this computer to your phone
    \\  {s} status    What this computer has saved, and what is left
    \\  {s} albums    Each album, and how many of its photos are left to save
    \\
    \\Justus must be running for pair, status and albums. If you used start, type
    \\them in a second terminal. With --json they answer in JSON.
    \\To save in another folder, add --storage <folder> to every command.
;

/// Matches the file in `main.core.ts`.
const socket_name = "command.sock";
/// The backend made way for one with a window. Matches `GAVE_WAY` in `main.core.ts`.
const gave_way = 75;
/// How long a question between two Justus programs may take.
const host_answer_ms = 2_000;
const start_poll_ms = 1_000;
/// How long a window gets to take the folder that `start` made free for it.
const window_start_ms = 3_000;
/// One that starts or stops is silent for a moment.
const silent_max_ms = 15_000;
/// As the window does: a backend that hangs must not keep the folder.
const stop_grace_s = 5;

pub fn run(io: Io, a: std.mem.Allocator, opts: Options) !u8 {
    const word = opts.words[0];
    const rest = opts.words[1..];
    for ([_][]const u8{ "help", "--help", "-h" }) |help| {
        if (!std.mem.eql(u8, word, help)) continue;
        const program = opts.program;
        try say(io, a, .stdout(), usage, .{ program, program, program, program, program });
        return 0;
    }
    if (std.mem.eql(u8, word, "--version")) {
        try say(io, a, .stdout(), "Justus {s}", .{version});
        return 0;
    }
    if (std.mem.eql(u8, word, "start") and rest.len == 0) return start(io, a, opts);
    for ([_][]const u8{ "pair", "status", "albums" }) |name| {
        if (std.mem.eql(u8, word, name)) return forward(io, a, opts);
    }
    const unknown = if (std.mem.eql(u8, word, "start")) rest[0] else word;
    return sayUnknown(io, a, unknown, opts);
}

fn sayUnknown(io: Io, a: std.mem.Allocator, word: []const u8, opts: Options) !u8 {
    try say(io, a, .stderr(), "There is no \"{s}\". See all commands: {s} help", .{ word, opts.program });
    return 2;
}

/// The first word after the command that no command knows.
fn unknownOption(words: []const []const u8) ?[]const u8 {
    for (words[1..]) |word| if (!std.mem.eql(u8, word, "--json")) return word;
    return null;
}

fn print(io: Io, file: Io.File, text: []const u8) !void {
    try file.writeStreamingAll(io, text);
}

fn say(io: Io, a: std.mem.Allocator, file: Io.File, comptime format: []const u8, args: anytype) !void {
    try print(io, file, try std.fmt.allocPrint(a, format ++ "\n", args));
}

fn forward(io: Io, a: std.mem.Allocator, opts: Options) !u8 {
    const stdout: Io.File = .stdout();
    const answer = try ask(io, a, opts.storage, .{
        .args = opts.words,
        .isTerminal = try stdout.isTty(io),
        .program = opts.program,
    }, .{ .out = stdout });
    switch (answer) {
        .code => |code| return code,
        .stopped => try say(io, a, .stderr(), "Justus closed before this was done. Try again.", .{}),
        .not_running => {
            if (unknownOption(opts.words)) |option| return sayUnknown(io, a, option, opts);
            const wants_json = opts.words.len > 1;
            const is_in_use = sidecar.isInUse(io, opts.storage);
            if (wants_json and std.mem.eql(u8, opts.words[0], "status")) {
                try say(io, a, stdout, "{{\"running\":{}}}", .{is_in_use});
            } else if (is_in_use) {
                const log_path = try std.fs.path.join(a, &.{ opts.storage, "backend.log" });
                try say(io, a, .stderr(), "Justus is running, but doesn't answer. If it was just started or closed, try again.", .{});
                try say(io, a, .stderr(), "If it keeps happening, the reason is in {s}", .{log_path});
            } else {
                try say(io, a, .stderr(), "Justus isn't running. To start it: {s} start", .{opts.program});
            }
        },
    }
    return 1;
}

const Question = struct {
    args: []const []const u8,
    isTerminal: bool,
    program: []const u8 = "justus",
};

const Answer = union(enum) {
    code: u8,
    /// The connection ended without a code.
    stopped,
    not_running,
};

const AskOptions = struct {
    /// Where the lines of the answer go.
    out: ?Io.File = null,
    /// For the whole answer. -1: as long as it takes.
    timeout_ms: i64 = -1,
};

fn connectTo(io: Io, a: std.mem.Allocator, storage: []const u8) !?posix.fd_t {
    if (try connectAt(try std.fs.path.join(a, &.{ storage, socket_name }))) |fd| return fd;
    return connectAt(sidecar.otherSocket(io, a, storage, .ask) orelse return null);
}

fn connectAt(path: []const u8) !?posix.fd_t {
    var addr: std.c.sockaddr.un = .{ .path = undefined };
    @memset(&addr.path, 0);
    // The backend does not listen on such a path either, but on the other one.
    if (path.len >= addr.path.len) return null;
    @memcpy(addr.path[0..path.len], path);
    const fd = std.c.socket(std.c.AF.UNIX, std.c.SOCK.STREAM, 0);
    if (fd < 0) return error.SocketFailed;
    _ = std.c.fcntl(fd, posix.F.SETFD, @as(c_int, posix.FD_CLOEXEC));
    if (std.c.connect(fd, @ptrCast(&addr), @sizeOf(std.c.sockaddr.un)) == 0) return fd;
    _ = std.c.close(fd);
    return null;
}

/// Asks the Justus that has `storage` open.
fn ask(io: Io, a: std.mem.Allocator, storage: []const u8, question: Question, options: AskOptions) !Answer {
    const fd = try connectTo(io, a, storage) orelse return .not_running;
    defer _ = std.c.close(fd);
    const line = try std.fmt.allocPrint(a, "{f}\n", .{std.json.fmt(question, .{})});
    const connection: Io.File = .{ .handle = fd, .flags = .{ .nonblocking = false } };
    connection.writeStreamingAll(io, line) catch return .stopped;
    return readAnswer(io, a, fd, options);
}

fn readAnswer(io: Io, a: std.mem.Allocator, fd: posix.fd_t, options: AskOptions) !Answer {
    const start_time = Io.Clock.awake.now(io);
    var received: std.ArrayList(u8) = .empty;
    defer received.deinit(a);
    var chunk: [4096]u8 = undefined;
    while (true) {
        while (std.mem.indexOfScalar(u8, received.items, '\n')) |end| {
            if (try readLine(io, a, received.items[0..end], options)) |code| return .{ .code = code };
            received.replaceRangeAssumeCapacity(0, end + 1, "");
        }
        if (options.timeout_ms >= 0) {
            const left = options.timeout_ms - start_time.untilNow(io, .awake).toMilliseconds();
            var pfd = [_]posix.pollfd{.{ .fd = fd, .events = posix.POLL.IN, .revents = 0 }};
            if (left <= 0 or try posix.poll(&pfd, @intCast(left)) == 0) return .stopped;
        }
        const n = posix.read(fd, &chunk) catch return .stopped;
        if (n == 0) return .stopped;
        try received.appendSlice(a, chunk[0..n]);
    }
}

/// Prints one line of an answer, or returns the code that ends it.
fn readLine(io: Io, a: std.mem.Allocator, line: []const u8, options: AskOptions) !?u8 {
    const Line = struct { out: ?[]const u8 = null, code: ?u8 = null };
    const parsed = try std.json.parseFromSlice(Line, a, line, .{ .ignore_unknown_fields = true });
    defer parsed.deinit();
    const text = parsed.value.out orelse return parsed.value.code;
    const file = options.out orelse return null;
    // In one write: a program that reads along never sees half a line.
    const whole = try std.mem.concat(a, u8, &.{ text, "\n" });
    defer a.free(whole);
    try print(io, file, whole);
    return null;
}

/// What the Justus that holds the folder says about itself.
pub const Holder = enum { with_window, without_window, silent };

/// Asks a Justus without a window to stop, so that this one can open its window. One with a window goes on.
pub fn askToGiveWay(io: Io, storage: []const u8) Holder {
    return switch (askHost(io, storage, "give-way") orelse return .silent) {
        0 => .without_window,
        1 => .with_window,
        else => .silent,
    };
}

fn askHolder(io: Io, storage: []const u8) Holder {
    return switch (askHost(io, storage, "has-window") orelse return .silent) {
        0 => .with_window,
        1 => .without_window,
        else => .silent,
    };
}

/// Null when nobody answered in time.
fn askHost(io: Io, storage: []const u8, word: []const u8) ?u8 {
    // Asked every second for as long as a window is open: nothing may stay behind.
    var arena: std.heap.ArenaAllocator = .init(std.heap.page_allocator);
    defer arena.deinit();
    const question: Question = .{ .args = &.{word}, .isTerminal = false };
    const answer = ask(io, arena.allocator(), storage, question, .{ .timeout_ms = host_answer_ms }) catch return null;
    return switch (answer) {
        .code => |code| code,
        .stopped, .not_running => null,
    };
}

/// Ctrl+C, a closed terminal or `kill` end the backend first, so that the folder is free once this process is gone.
const stopping = struct {
    var is_asked: std.atomic.Value(bool) = .init(false);
    /// The end of the backend's stdin that stops it when it closes.
    var stdin_write: std.atomic.Value(posix.fd_t) = .init(-1);
    /// The backend that runs; 0 for none.
    var pid: std.atomic.Value(posix.pid_t) = .init(0);

    /// Only what a signal handler may do.
    fn onStop(_: posix.SIG) callconv(.c) void {
        const is_again = is_asked.swap(true, .seq_cst);
        if (pid.load(.seq_cst) == 0) std.c._exit(0);
        if (is_again) return onLate(.ALRM);
        _ = std.c.close(stdin_write.load(.seq_cst));
        _ = std.c.alarm(stop_grace_s);
    }

    fn onLate(_: posix.SIG) callconv(.c) void {
        const running = pid.load(.seq_cst);
        if (running != 0) _ = std.c.kill(running, .KILL);
    }

    fn listen() void {
        handle(.ALRM, onLate);
        for ([_]posix.SIG{ .INT, .TERM, .HUP }) |signal| {
            var before: posix.Sigaction = undefined;
            posix.sigaction(signal, null, &before);
            // `nohup` and scripts turn some off on purpose.
            if (before.handler.handler != posix.SIG.IGN) handle(signal, onStop);
        }
    }

    fn handle(signal: posix.SIG, handler: *const fn (posix.SIG) callconv(.c) void) void {
        const action: posix.Sigaction = .{
            .handler = .{ .handler = handler },
            .mask = posix.sigemptyset(),
            .flags = posix.SA.RESTART,
        };
        posix.sigaction(signal, &action, null);
    }
};

/// The terminal can be gone while Justus goes on.
fn tell(io: Io, a: std.mem.Allocator, comptime format: []const u8, args: anytype) void {
    say(io, a, .stdout(), format, args) catch {};
}

/// Keeps Justus running without a window, also after somebody opened and closed one.
fn start(io: Io, a: std.mem.Allocator, opts: Options) !u8 {
    const storage_dir = try sidecar.openStorage(io, opts);
    defer storage_dir.close(io);
    var stdin: [2]posix.fd_t = undefined;
    // The write end stays open until this process ends: then the backend ends too.
    if (!sidecar.openPipe(&stdin)) return error.PipeFailed;
    stopping.stdin_write.store(stdin[1], .seq_cst);
    stopping.listen();

    var is_told = false;
    var silent_ms: u64 = 0;
    while (true) {
        const lock = try sidecar.openLock(io, storage_dir);
        if (!try lock.tryLock(io, .exclusive)) {
            lock.close(io);
            const holder = askHolder(io, opts.storage);
            if (holder == .without_window) {
                tell(io, a, "Justus is already running without a window.", .{});
                return 0;
            }
            silent_ms = if (holder == .silent) silent_ms + start_poll_ms else 0;
            if (!is_told and holder == .with_window) {
                is_told = true;
                tell(io, a, "Justus is open. When you close it, it goes on running here without a window.", .{});
            } else if (!is_told and silent_ms > silent_max_ms) {
                is_told = true;
                tell(io, a, "Another Justus uses this folder. This one starts when that one stops.", .{});
            }
            try io.sleep(.fromMilliseconds(start_poll_ms), .awake);
            continue;
        }
        is_told = false;
        silent_ms = 0;
        const end = try runBackend(io, a, .{
            .opts = opts,
            .storage_dir = storage_dir,
            .lock = lock,
            .stdin = .{ .handle = stdin[0], .flags = .{ .nonblocking = false } },
            .has_window = false,
        });
        lock.close(io);
        if (stopping.is_asked.load(.seq_cst)) return 0;
        if (end != .gave_way) {
            const log_path = try std.fs.path.join(a, &.{ opts.storage, "backend.log" });
            switch (end) {
                .not_started => try say(io, a, .stderr(), "Justus couldn't start. Try again.", .{}),
                else => try say(io, a, .stderr(), "Justus stopped. Start it again: {s} start", .{opts.program}),
            }
            try say(io, a, .stderr(), "If it keeps happening, the reason is in {s}", .{log_path});
            return 1;
        }
        try io.sleep(.fromMilliseconds(window_start_ms), .awake);
    }
}

const End = enum { not_started, stopped, gave_way };

/// Until the backend ends.
fn runBackend(io: Io, a: std.mem.Allocator, launch: sidecar.Launch) !End {
    const closing = &stopping.is_asked;
    var backend = sidecar.spawnBackend(io, a, launch, sidecar.pickPort(sidecar.preferred_port)) catch |err| {
        std.log.err("spawning the backend failed: {t}", .{err});
        return .not_started;
    };
    stopping.pid.store(backend.child.id.?, .seq_cst);
    defer stopping.pid.store(0, .seq_cst);
    // Nobody opens its page: what the handoff says is not needed, only that it came.
    _ = sidecar.awaitHandoff(io, a, &backend, launch, closing) catch |err| {
        if (!closing.load(.seq_cst)) std.log.err("waiting for the handoff failed: {t}", .{err});
        const id = backend.child.id orelse return .not_started;
        posix.kill(id, .KILL) catch {};
        return if (gaveWay(try backend.child.wait(io))) .gave_way else .not_started;
    };
    // It can be another one by now: the first lost its port.
    stopping.pid.store(backend.child.id.?, .seq_cst);
    tell(io, a, "Justus is running without a window. Press Ctrl+C to stop it.", .{});
    return if (gaveWay(try backend.child.wait(io))) .gave_way else .stopped;
}

fn gaveWay(term: std.process.Child.Term) bool {
    return term == .exited and term.exited == gave_way;
}

const testing = std.testing;

fn answerFrom(a: std.mem.Allocator, text: []const u8, options: AskOptions) !Answer {
    var fds: [2]posix.fd_t = undefined;
    try testing.expect(sidecar.openPipe(&fds));
    defer _ = std.c.close(fds[0]);
    try testing.expectEqual(@as(isize, @intCast(text.len)), std.c.write(fds[1], text.ptr, text.len));
    _ = std.c.close(fds[1]);
    return readAnswer(testing.io, a, fds[0], options);
}

test "an answer is its lines, then its code" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    const out = try tmp.dir.createFile(testing.io, "out", .{ .read = true });
    defer out.close(testing.io);
    const text = "{\"out\":\"1 album \\u001b[0m\"}\n{\"out\":\"\"}\n{\"code\":2}\n{\"out\":\"late\"}\n";
    const answer = try answerFrom(testing.allocator, text, .{ .out = out });
    try testing.expectEqual(Answer{ .code = 2 }, answer);
    var printed: [64]u8 = undefined;
    const n = try out.readPositionalAll(testing.io, &printed, 0);
    try testing.expectEqualStrings("1 album \x1b[0m\n\n", printed[0..n]);
}

test "a connection that ends without a code is a Justus that stopped" {
    try testing.expectEqual(Answer.stopped, try answerFrom(testing.allocator, "{\"out\":\"x\"}\n{\"co", .{}));
    try testing.expectEqual(Answer.stopped, try answerFrom(testing.allocator, "", .{ .timeout_ms = 1_000 }));
}

test "a Justus that does not answer another one in time is left" {
    var fds: [2]posix.fd_t = undefined;
    try testing.expect(sidecar.openPipe(&fds));
    defer _ = std.c.close(fds[0]);
    defer _ = std.c.close(fds[1]);
    try testing.expectEqual(Answer.stopped, try readAnswer(testing.io, testing.allocator, fds[0], .{ .timeout_ms = 50 }));
}

test "without a socket nobody answers, also where the path is too long for one" {
    var arena: std.heap.ArenaAllocator = .init(testing.allocator);
    defer arena.deinit();
    try testing.expectEqual(null, try connectTo(testing.io, arena.allocator(), "/nowhere/at/all"));
    try testing.expectEqual(null, try connectTo(testing.io, arena.allocator(), &@as([200]u8, @splat('x'))));
}

test "a folder that cannot hold a socket is reached through the other one" {
    var arena: std.heap.ArenaAllocator = .init(testing.allocator);
    defer arena.deinit();
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    const long: [120]u8 = @splat('x');
    try tmp.dir.createDirPath(testing.io, &long);
    const storage = try tmp.dir.realPathFileAlloc(testing.io, &long, arena.allocator());
    const path = sidecar.otherSocket(testing.io, arena.allocator(), storage, .listen).?;
    defer Io.Dir.cwd().deleteTree(testing.io, std.fs.path.dirname(path).?) catch {};
    var addr: std.c.sockaddr.un = .{ .path = undefined };
    @memset(&addr.path, 0);
    @memcpy(addr.path[0..path.len], path);
    const server = std.c.socket(std.c.AF.UNIX, std.c.SOCK.STREAM, 0);
    defer _ = std.c.close(server);
    try testing.expectEqual(0, std.c.bind(server, @ptrCast(&addr), @sizeOf(std.c.sockaddr.un)));
    try testing.expectEqual(0, std.c.listen(server, 1));
    const fd = try connectTo(testing.io, arena.allocator(), storage);
    _ = std.c.close(fd orelse return error.NobodyAnswered);
}

test "the word that no command knows is named" {
    try testing.expectEqual(null, unknownOption(&.{ "status", "--json" }));
    try testing.expectEqualStrings("--all", unknownOption(&.{ "status", "--json", "--all" }).?);
}

test {
    _ = &run;
}
