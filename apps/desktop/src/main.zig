//! Justus desktop host: a thin launcher.
//!
//! With words after it, such as `justus status`, it runs a command instead of
//! opening a window (`command.zig`).
//!
//! 1. take the single-instance lock in the storage dir (a second launch for
//!    the same storage is a no-op),
//! 2. open the window on a local "Starting" page,
//! 3. spawn the sidecar `bare` running the packed backend, with a stdin pipe
//!    and a private handoff pipe,
//! 4. read the handoff line (origin + one-time bootstrap nonce) and navigate to
//!    the loopback origin with `window.__ekrooh = { bootstrap }` injected
//!    (ADR 0003, same as the mobile hosts),
//! 5. on window close, close the backend's stdin; it exits on EOF.
//!
//! A backend that fails to start, or dies under the open window, turns the
//! page into an error page pointing at its log instead of a silent exit. The
//! WebSocket + nonce is the only contract: the page cannot tell this host from
//! the Android or iOS ones.

const std = @import("std");
const Io = std.Io;
const builtin = @import("builtin");
const posix = std.posix;
const command = @import("command.zig");
const sidecar = @import("backend.zig");
const Backend = sidecar.Backend;
const Handoff = sidecar.Handoff;
const Launch = sidecar.Launch;

// webview/webview C API (core/include/webview/api.h). Declared by hand: the
// surface we use is a handful of functions.
const Webview = ?*anyopaque;
const DispatchFn = *const fn (Webview, ?*anyopaque) callconv(.c) void;
extern fn webview_create(debug: c_int, window: ?*anyopaque) Webview;
extern fn webview_destroy(w: Webview) c_int;
extern fn webview_run(w: Webview) c_int;
extern fn webview_terminate(w: Webview) c_int;
extern fn webview_dispatch(w: Webview, f: DispatchFn, arg: ?*anyopaque) c_int;
extern fn webview_set_title(w: Webview, title: [*:0]const u8) c_int;
extern fn webview_set_size(w: Webview, width: c_int, height: c_int, hints: c_int) c_int;
extern fn webview_set_html(w: Webview, html: [*:0]const u8) c_int;
extern fn webview_init(w: Webview, js: [*:0]const u8) c_int;
extern fn webview_navigate(w: Webview, url: [*:0]const u8) c_int;
extern fn webview_get_window(w: Webview) ?*anyopaque;

// GTK (Linux only): the window icon comes from the window, not a bundle.
const gtk = struct {
    extern fn gtk_window_set_icon_from_file(window: *anyopaque, filename: [*:0]const u8, err: ?*anyopaque) c_int;
};

pub fn main(init: std.process.Init) u8 {
    return run(init) catch |err| {
        if (err != error.Refused) std.log.err("{t}", .{err});
        return 1;
    };
}

fn run(init: std.process.Init) !u8 {
    const arena = init.arena.allocator();
    const io = init.io;
    const opts = try sidecar.resolveOptions(init, arena);
    if (opts.words.len > 0) return command.run(io, arena, opts);

    const storage_dir = try sidecar.openStorage(io, opts);
    defer storage_dir.close(io);
    const lock = try sidecar.openLock(io, storage_dir);
    defer lock.close(io);
    if (!try takeLock(io, lock, opts.storage)) {
        std.log.info("already running for {s}; nothing to do", .{opts.storage});
        return 0;
    }

    const w = webview_create(@intFromBool(opts.debug), null) orelse return error.WebviewCreateFailed;
    defer _ = webview_destroy(w);
    _ = webview_set_title(w, "Justus");
    if (builtin.os.tag == .linux) {
        // Best effort: a missing icon leaves GTK's default, nothing more.
        const icon = try std.fs.path.joinZ(arena, &.{ opts.resources, "justus.png" });
        if (webview_get_window(w)) |window| _ = gtk.gtk_window_set_icon_from_file(window, icon, null);
    }
    _ = webview_set_size(w, 1024, 720, 0);
    _ = webview_set_html(w, starting_html);

    var app: App = .{
        .webview = w,
        .log_path = try std.fs.path.join(arena, &.{ opts.storage, "backend.log" }),
        .handoff_copy = init.environ_map.get("JUSTUS_TEST_HANDOFF_COPY"),
        .arena = .init(std.heap.page_allocator),
    };
    defer app.arena.deinit();

    var stdin: [2]posix.fd_t = undefined;
    if (!sidecar.openPipe(&stdin)) return error.PipeFailed;
    defer _ = std.c.close(stdin[0]);
    const stdin_write: Io.File = .{ .handle = stdin[1], .flags = .{ .nonblocking = false } };
    const launch: Launch = .{
        .opts = opts,
        .storage_dir = storage_dir,
        .lock = lock,
        .stdin = .{ .handle = stdin[0], .flags = .{ .nonblocking = false } },
        .has_window = true,
    };

    var backend = sidecar.spawnBackend(io, arena, launch, sidecar.pickPort(sidecar.preferred_port)) catch |err| {
        std.log.err("spawning the backend failed: {t}", .{err});
        stdin_write.close(io);
        _ = webview_set_html(w, try errorPage(arena, "could not be started", app.log_path));
        _ = webview_run(w);
        return 1;
    };

    // From here on only the supervisor reaps the child.
    const supervisor = std.Thread.spawn(.{}, superviseBackend, .{ io, &app, &backend, launch }) catch |err| {
        _ = std.c.close(backend.handoff);
        stdin_write.close(io);
        backend.child.kill(io);
        return err;
    };

    const rc = webview_run(w);
    std.log.info("webview_run returned {d}", .{rc});

    // Window closed: a backend exit from now on is the one we asked for.
    app.closing.store(true, .seq_cst);
    shutdownBackend(io, &backend, stdin_write, supervisor);
    return if (app.failed.load(.seq_cst)) 1 else 0;
}

/// State shared between the UI thread and the supervisor thread.
const App = struct {
    webview: Webview,
    log_path: []const u8,
    /// Test hook (smoke test only): also write the received handoff here, so
    /// a test can prove the page redeemed the nonce by replaying it.
    handoff_copy: ?[]const u8,
    /// Used only by the supervisor thread; freed after it is joined, so it
    /// outlives every callback the thread dispatches.
    arena: std.heap.ArenaAllocator,
    /// Set once the window has been closed.
    closing: std.atomic.Value(bool) = .init(false),
    /// Set when an error page was shown; the exit code reports it.
    failed: std.atomic.Value(bool) = .init(false),
};

/// False when Justus runs already with a window. A window that was just closed
/// holds the lock for as long as its backend shuts down, and opening Justus
/// again right after must not do nothing. A Justus without a window is asked to
/// give way; `justus start` starts it again once this window is closed.
fn takeLock(io: Io, lock: Io.File, storage: []const u8) !bool {
    var waited: u64 = 0;
    var has_window = false;
    while (!try lock.tryLock(io, .exclusive)) : (waited += sidecar.shutdown_poll_ms) {
        // One that is only starting does not listen yet, and gives way once it has started.
        const limit: u64 = if (has_window) sidecar.shutdown_grace_ms else 3 * sidecar.shutdown_grace_ms;
        if (waited >= limit) return false;
        if (waited % 1_000 == 0) has_window = command.askToGiveWay(io, storage) == .with_window;
        try io.sleep(.fromMilliseconds(sidecar.shutdown_poll_ms), .awake);
    }
    return true;
}

/// Supervisor thread: read the handoff, point the window at the backend (or
/// at an error page), then reap the backend and report an unexpected exit.
fn superviseBackend(io: Io, app: *App, backend: *Backend, launch: Launch) void {
    const a = app.arena.allocator();
    var started = false;
    if (sidecar.awaitHandoff(io, a, backend, launch, &app.closing)) |handoff| {
        if (navigation(a, handoff)) |nav| {
            std.log.info("opening {s}", .{handoff.origin});
            _ = webview_dispatch(app.webview, navigateOnUi, nav);
            started = true;
            if (app.handoff_copy) |path| writeHandoffCopy(io, a, path, handoff);
        } else |err| {
            std.log.err("unusable handoff: {t}", .{err});
            showError(app, "sent an unusable handoff");
        }
    } else |err| {
        std.log.err("waiting for the handoff failed: {t}", .{err});
        showError(app, switch (err) {
            error.HandoffTimeout => "did not start in time",
            error.BackendExited => "stopped while starting",
            else => "sent an unusable handoff",
        });
    }
    // No id: the backend that lost its port is reaped, and none took its place.
    if (backend.child.id) |id| {
        // A backend that could not hand off is of no use; do not wait on it.
        if (!started) posix.kill(id, .KILL) catch {};
        if (backend.child.wait(io)) |term| {
            std.log.info("backend exited: {f}", .{term});
        } else |err| {
            std.log.warn("waiting on the backend failed: {t}", .{err});
        }
    }
    backend.exited.store(true, .seq_cst);
    if (started) showError(app, "stopped unexpectedly");
}

fn writeHandoffCopy(io: Io, a: std.mem.Allocator, path: []const u8, handoff: Handoff) void {
    const json = std.fmt.allocPrint(a, "{{\"origin\":\"{s}\",\"bootstrap\":\"{s}\"}}", .{ handoff.origin, handoff.bootstrap }) catch return;
    Io.Dir.cwd().writeFile(io, .{
        .sub_path = path,
        .data = json,
        .flags = .{ .permissions = .fromMode(0o600) },
    }) catch |err| std.log.warn("writing the handoff copy failed: {t}", .{err});
}

/// Replace the page with an error page, from any thread. A no-op once the
/// window has closed (the dispatched callback then never runs).
fn showError(app: *App, what: []const u8) void {
    if (app.closing.load(.seq_cst)) return;
    app.failed.store(true, .seq_cst);
    const html = errorPage(app.arena.allocator(), what, app.log_path) catch return;
    _ = webview_dispatch(app.webview, setHtmlOnUi, @constCast(html.ptr));
}

fn setHtmlOnUi(w: Webview, arg: ?*anyopaque) callconv(.c) void {
    _ = webview_set_html(w, @ptrCast(arg.?));
}

const Navigation = struct {
    script: [:0]const u8,
    url: [:0]const u8,
};

fn navigateOnUi(w: Webview, arg: ?*anyopaque) callconv(.c) void {
    const nav: *const Navigation = @ptrCast(@alignCast(arg.?));
    _ = webview_init(w, nav.script);
    _ = webview_navigate(w, nav.url);
}

fn navigation(a: std.mem.Allocator, handoff: Handoff) !*Navigation {
    const nav = try a.create(Navigation);
    nav.* = .{
        .script = try bootstrapScript(a, handoff),
        .url = try a.dupeSentinel(u8, handoff.origin, 0),
    };
    return nav;
}

/// Close the backend's stdin (it exits by itself on EOF), give it a bounded
/// grace period, then SIGKILL so a wedged backend cannot hang the host.
fn shutdownBackend(io: Io, backend: *Backend, stdin: Io.File, supervisor: std.Thread) void {
    stdin.close(io);
    var waited: u64 = 0;
    while (!backend.exited.load(.seq_cst) and waited < sidecar.shutdown_grace_ms) : (waited += sidecar.shutdown_poll_ms) {
        io.sleep(.fromMilliseconds(sidecar.shutdown_poll_ms), .awake) catch break;
    }
    if (!backend.exited.load(.seq_cst)) {
        std.log.warn("backend did not exit on stdin EOF; killing it", .{});
        posix.kill(backend.pid.load(.seq_cst), .KILL) catch {};
    }
    supervisor.join();
}

/// Injects the nonce on the backend's origin only, never into a page the
/// webview might be navigated to later. The nonce is base64url and the origin
/// is checked by `parseHandoff`, so both are safe inside JS string literals;
/// anything else is refused rather than escaped.
fn bootstrapScript(a: std.mem.Allocator, handoff: Handoff) ![:0]const u8 {
    for (handoff.bootstrap) |c| {
        if (!std.ascii.isAlphanumeric(c) and c != '-' and c != '_') return error.UnsafeBootstrap;
    }
    return std.fmt.allocPrintSentinel(a, "if (location.origin === \"{s}\") window.__ekrooh = {{ bootstrap: \"{s}\" }};", .{ handoff.origin, handoff.bootstrap }, 0);
}

const page_style =
    \\<style>
    \\:root { color-scheme: light dark; background: #F8FAFC; color: #0F172A; }
    \\@media (prefers-color-scheme: dark) { :root { background: #020617; color: #F8FAFC; } }
    \\body { font: 15px -apple-system, system-ui, sans-serif; margin: 0; height: 100vh;
    \\  display: flex; flex-direction: column; align-items: center; justify-content: center; }
    \\p { max-width: 36em; text-align: center; opacity: .75; }
    \\code { word-break: break-all; }
    \\</style>
;

const starting_html = "<!doctype html>" ++ page_style ++ "<p>Starting Justus&hellip;</p>";

fn errorPage(a: std.mem.Allocator, what: []const u8, log_path: []const u8) ![:0]const u8 {
    var log_html: std.ArrayList(u8) = .empty;
    for (log_path) |c| switch (c) {
        '&' => try log_html.appendSlice(a, "&amp;"),
        '<' => try log_html.appendSlice(a, "&lt;"),
        '>' => try log_html.appendSlice(a, "&gt;"),
        '"' => try log_html.appendSlice(a, "&quot;"),
        else => try log_html.append(a, c),
    };
    return std.fmt.allocPrintSentinel(a, "<!doctype html>{s}<h2>Justus {s}</h2>" ++
        "<p>Close this window and open Justus again. If it keeps happening, " ++
        "the backend log is at <code>{s}</code>.</p>", .{ page_style, what, log_html.items }, 0);
}

test "bootstrapScript scopes the nonce to the origin and refuses escapes" {
    var arena: std.heap.ArenaAllocator = .init(std.testing.allocator);
    defer arena.deinit();
    const origin = "http://127.0.0.1:1";
    try std.testing.expectError(error.UnsafeBootstrap, bootstrapScript(arena.allocator(), .{ .origin = origin, .bootstrap = "a\"b" }));
    const js = try bootstrapScript(arena.allocator(), .{ .origin = origin, .bootstrap = "ok-_1" });
    try std.testing.expectEqualStrings("if (location.origin === \"http://127.0.0.1:1\") window.__ekrooh = { bootstrap: \"ok-_1\" };", js);
}

test "errorPage escapes the log path" {
    var arena: std.heap.ArenaAllocator = .init(std.testing.allocator);
    defer arena.deinit();
    const html = try errorPage(arena.allocator(), "stopped", "/tmp/<a>&\"");
    try std.testing.expect(std.mem.indexOf(u8, html, "/tmp/&lt;a&gt;&amp;&quot;") != null);
}

test {
    // Compile the host's run path too, not only the helpers tested above.
    _ = &run;
    _ = command;
    _ = sidecar;
}
