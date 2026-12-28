//! `justus` in a terminal. `start` keeps a backend running without a window. The other commands are answered by
//! the Justus that runs, over a socket in its storage folder: this file sends the words and prints what comes back
//! (apps/backend/src/command-line).

const std = @import("std");
const Io = std.Io;
const posix = std.posix;
const sidecar = @import("backend.zig");
const Options = sidecar.Options;

const usage =
    \\Justus saves your phone's albums on this computer.
    \\
    \\  justus           Open Justus
    \\  justus start     Run Justus without a window, until you press Ctrl+C
    \\  justus pair      Add this computer to your phone
    \\  justus status    What this computer has saved, and what is left
    \\  justus albums    The same for each album
    \\
    \\Justus must be running for pair, status and albums. With --json they
    \\answer in JSON. --storage <folder> uses another folder than the usual one.
    \\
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
/// An older Justus never says whether it has a window.
const silent_max_ms = 15_000;

pub fn run(io: Io, a: std.mem.Allocator, opts: Options) !u8 {
    const word = opts.words[0];
    const rest = opts.words[1..];
    for ([_][]const u8{ "help", "--help", "-h" }) |help| {
        if (!std.mem.eql(u8, word, help)) continue;
        try print(io, .stdout(), usage);
        return 0;
    }
    if (std.mem.eql(u8, word, "start") and rest.len == 0) return start(io, a, opts);
    for ([_][]const u8{ "pair", "status", "albums" }) |name| {
        if (std.mem.eql(u8, word, name)) return forward(io, a, opts);
    }
    const unknown = if (std.mem.eql(u8, word, "start")) rest[0] else word;
    try say(io, a, .stderr(), "There is no \"{s}\". See all commands: justus help", .{unknown});
    return 2;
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
    }, .{ .out = stdout });
    switch (answer) {
        .code => |code| return code,
        .stopped => try say(io, a, .stderr(), "Justus stopped before it answered.", .{}),
        .not_running => {
            const wants_json = opts.words.len == 2 and std.mem.eql(u8, opts.words[1], "--json");
            if (wants_json and std.mem.eql(u8, opts.words[0], "status")) {
                try print(io, stdout, "{\"running\":false}\n");
            } else {
                try say(io, a, .stderr(), "Justus isn't running. To start it: justus start", .{});
            }
        },
    }
    return 1;
}

const Question = struct {
    args: []const []const u8,
    isTerminal: bool,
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

fn connectTo(a: std.mem.Allocator, storage: []const u8) !?posix.fd_t {
    const path = try std.fs.path.join(a, &.{ storage, socket_name });
    var addr: std.c.sockaddr.un = .{ .path = undefined };
    @memset(&addr.path, 0);
    // The backend does not listen on such a path either, and says so in its log.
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
    const fd = try connectTo(a, storage) orelse return .not_running;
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

/// Asks a Justus without a window to stop, so that this one can open its window. Does nothing to one with a window.
pub fn askToGiveWay(io: Io, a: std.mem.Allocator, storage: []const u8) void {
    const question: Question = .{ .args = &.{"give-way"}, .isTerminal = false };
    _ = ask(io, a, storage, question, .{ .timeout_ms = host_answer_ms }) catch {};
}

const Holder = enum { with_window, without_window, silent };

fn askHolder(io: Io, a: std.mem.Allocator, storage: []const u8) Holder {
    const question: Question = .{ .args = &.{"has-window"}, .isTerminal = false };
    const answer = ask(io, a, storage, question, .{ .timeout_ms = host_answer_ms }) catch return .silent;
    return switch (answer) {
        .code => |code| if (code == 0) .with_window else .without_window,
        .stopped, .not_running => .silent,
    };
}

/// Keeps Justus running without a window, also after somebody opened and closed one.
fn start(io: Io, a: std.mem.Allocator, opts: Options) !u8 {
    const storage_dir = try sidecar.openStorage(io, opts);
    defer storage_dir.close(io);
    var stdin: [2]posix.fd_t = undefined;
    // The write end stays open until this process ends: then the backend ends too.
    if (!sidecar.openPipe(&stdin)) return error.PipeFailed;

    var is_told_of_window = false;
    var silent_ms: u64 = 0;
    while (true) {
        const lock = try sidecar.openLock(io, storage_dir);
        if (!try lock.tryLock(io, .exclusive)) {
            lock.close(io);
            const holder = askHolder(io, a, opts.storage);
            if (holder == .without_window) {
                try say(io, a, .stdout(), "Justus is already running without a window.", .{});
                return 0;
            }
            silent_ms += start_poll_ms;
            const has_window = holder == .with_window or silent_ms > silent_max_ms;
            if (has_window and !is_told_of_window) {
                is_told_of_window = true;
                try say(io, a, .stdout(), "Justus is open. When you close it, it goes on running here without a window.", .{});
            }
            try io.sleep(.fromMilliseconds(start_poll_ms), .awake);
            continue;
        }
        is_told_of_window = false;
        silent_ms = 0;
        const term = try runBackend(io, a, .{
            .opts = opts,
            .storage_dir = storage_dir,
            .lock = lock,
            .stdin = .{ .handle = stdin[0], .flags = .{ .nonblocking = false } },
            .has_window = false,
        });
        lock.close(io);
        if (term == null or term.? != .exited or term.?.exited != gave_way) {
            const log_path = try std.fs.path.join(a, &.{ opts.storage, "backend.log" });
            const what = if (term == null) "couldn't start" else "stopped";
            try say(io, a, .stderr(), "Justus {s}. Its log: {s}", .{ what, log_path });
            return 1;
        }
        try io.sleep(.fromMilliseconds(window_start_ms), .awake);
    }
}

/// Until the backend ends. Null when it did not start.
fn runBackend(io: Io, a: std.mem.Allocator, launch: sidecar.Launch) !?std.process.Child.Term {
    const closing: std.atomic.Value(bool) = .init(false);
    var backend = sidecar.spawnBackend(io, a, launch, sidecar.pickPort(sidecar.preferred_port)) catch |err| {
        std.log.err("spawning the backend failed: {t}", .{err});
        return null;
    };
    // Nobody opens its page: what the handoff says is not needed, only that it came.
    _ = sidecar.awaitHandoff(io, a, &backend, launch, &closing) catch |err| {
        std.log.err("waiting for the handoff failed: {t}", .{err});
        if (backend.child.id) |id| {
            posix.kill(id, .KILL) catch {};
            _ = backend.child.wait(io) catch {};
        }
        return null;
    };
    try say(io, a, .stdout(), "Justus is running without a window. Press Ctrl+C to stop it.", .{});
    return try backend.child.wait(io);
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

test "no socket, or a path too long for one, is no Justus" {
    var arena: std.heap.ArenaAllocator = .init(testing.allocator);
    defer arena.deinit();
    try testing.expectEqual(null, try connectTo(arena.allocator(), "/nowhere/at/all"));
    try testing.expectEqual(null, try connectTo(arena.allocator(), &@as([200]u8, @splat('x'))));
}

test {
    _ = &run;
}
