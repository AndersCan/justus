const std = @import("std");

pub fn build(b: *std.Build) void {
    const target = b.standardTargetOptions(.{});
    const optimize = b.standardOptimizeOption(.{});

    const options = b.addOptions();
    options.addOption([]const u8, "version", b.option([]const u8, "version", "What `justus --version` says") orelse "unknown");

    const webview = b.dependency("webview", .{});

    // On Linux the window is a program of its own: `src/cli.zig` says why.
    const is_linux = target.result.os.tag == .linux;
    const exe = b.addExecutable(.{
        .name = if (is_linux) "justus-window" else "justus",
        .root_module = b.createModule(.{
            .root_source_file = b.path("src/main.zig"),
            .target = target,
            .optimize = optimize,
            .link_libc = true,
            .link_libcpp = true,
        }),
    });

    exe.root_module.addOptions("build_options", options);

    // webview/webview is C++ behind a C API; compile its single translation
    // unit straight into the host so the result is one static executable.
    exe.root_module.addIncludePath(webview.path("core/include"));
    exe.root_module.addCSourceFile(.{
        .file = webview.path("core/src/webview.cc"),
        .flags = &.{ "-std=c++14", "-DWEBVIEW_STATIC" },
        .language = .cpp,
    });

    switch (target.result.os.tag) {
        .macos => {
            // An explicit `-Dtarget` (e.g. `aarch64-macos.12.0`, to set the
            // deployment target) turns off native SDK detection; pass the SDK
            // with `-Dsdk="$(xcrun --show-sdk-path)"`.
            if (b.option([]const u8, "sdk", "macOS SDK path, needed with an explicit -Dtarget")) |sdk| {
                exe.root_module.addSystemFrameworkPath(.{ .cwd_relative = b.pathJoin(&.{ sdk, "System/Library/Frameworks" }) });
                exe.root_module.addSystemIncludePath(.{ .cwd_relative = b.pathJoin(&.{ sdk, "usr/include" }) });
                exe.root_module.addLibraryPath(.{ .cwd_relative = b.pathJoin(&.{ sdk, "usr/lib" }) });
            }
            exe.root_module.linkFramework("WebKit", .{});
            exe.root_module.linkFramework("AppKit", .{});
        },
        .linux => {
            // pkg-config names; webview/webview needs the 4.1 (libsoup3) ABI.
            exe.root_module.linkSystemLibrary("gtk+-3.0", .{});
            exe.root_module.linkSystemLibrary("webkit2gtk-4.1", .{});
        },
        else => @panic("desktop host: only macOS and Linux are wired up so far"),
    }

    b.installArtifact(exe);

    const tests = b.addTest(.{ .root_module = exe.root_module });
    const test_step = b.step("test", "Run host unit tests");
    test_step.dependOn(&b.addRunArtifact(tests).step);

    if (is_linux) {
        const cli = b.addExecutable(.{
            .name = "justus",
            .root_module = b.createModule(.{
                .root_source_file = b.path("src/cli.zig"),
                .target = target,
                .optimize = optimize,
                .link_libc = true,
            }),
        });
        cli.root_module.addOptions("build_options", options);
        b.installArtifact(cli);
        const cli_tests = b.addTest(.{ .root_module = cli.root_module });
        test_step.dependOn(&b.addRunArtifact(cli_tests).step);
    }

    const run_cmd = b.addRunArtifact(exe);
    run_cmd.step.dependOn(b.getInstallStep());
    run_cmd.addPassthruArgs();
    b.step("run", "Run the host").dependOn(&run_cmd.step);
}
