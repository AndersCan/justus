//! `justus` on Linux: the commands, or the window next to it (`justus-window`). Two programs, because the window
//! needs GTK and WebKitGTK to start at all, and a computer without a screen has neither.

const std = @import("std");
const command = @import("command.zig");
const sidecar = @import("backend.zig");

pub fn main(init: std.process.Init) u8 {
    return run(init) catch |err| {
        if (err != error.Refused) std.log.err("{t}", .{err});
        return 1;
    };
}

fn run(init: std.process.Init) !u8 {
    const arena = init.arena.allocator();
    const opts = try sidecar.resolveOptions(init, arena);
    if (opts.words.len > 0) return command.run(init.io, arena, opts);

    const args = try init.minimal.args.toSlice(arena);
    const dir = try std.process.executableDirPathAlloc(init.io, arena);
    var argv: std.ArrayList([]const u8) = .empty;
    try argv.append(arena, try std.fs.path.join(arena, &.{ dir, "justus-window" }));
    for (args[1..]) |arg| try argv.append(arena, arg);
    return std.process.replace(init.io, .{ .argv = argv.items });
}

test {
    _ = &run;
    _ = command;
    _ = sidecar;
}
