package org.takt.scenario;

import com.intellij.execution.*;
import com.intellij.execution.executors.DefaultRunExecutor;
import com.intellij.execution.process.*;
import com.intellij.execution.runners.*;
import com.intellij.openapi.application.*;
import com.intellij.openapi.fileEditor.FileEditorManager;
import com.intellij.openapi.options.ShowSettingsUtil;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.startup.StartupActivity;
import com.intellij.openapi.ui.TextFieldWithBrowseButton;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.psi.PsiManager;
import com.redhat.devtools.lsp4ij.*;
import org.takt.intellij.lsp.*;
import org.takt.intellij.run.*;
import javax.imageio.ImageIO;
import javax.swing.*;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.nio.file.*;
import java.util.List;
import java.util.*;
import java.util.concurrent.*;

/** Runs only as a separate test plugin in a fresh, non-headless IDE sandbox. */
public final class ToolScenario implements StartupActivity.DumbAware {
    private Path root;
    private Project project;
    private JDialog settingsDialog;
    private JPanel settingsPanel;
    private final List<String> events = new ArrayList<>();
    private static final long TIMEOUT = 40;

    @Override public void runActivity(Project project) {
        String directory = System.getProperty("takt.scenario.root");
        if (directory == null) return;
        this.root = Path.of(directory);
        this.project = project;
        // Guard against running a fixture in any profile except the explicitly supplied sandbox.
        if (!PathManager.getConfigPath().startsWith(root.resolve("sandbox").toString()))
            throw new IllegalStateException("Not the isolated scenario config");
        com.intellij.util.concurrency.AppExecutorUtil.getAppExecutorService().execute(() -> {
            int code = 1;
            try {
                scenario();
                record("PASS: complete real IDE scenario");
                code = 0;
            } catch (Throwable failure) {
                record("FAIL: " + failure);
                try { if (settingsDialog != null) snapshot("failure"); } catch (Exception ignored) { }
                try {
                    var sw = new java.io.StringWriter();
                    failure.printStackTrace(new java.io.PrintWriter(sw));
                    Files.writeString(root.resolve("failure.txt"), sw.toString());
                } catch (Exception ignored) { }
            } finally {
                try { Files.writeString(root.resolve("exit-code"), Integer.toString(code)); }
                catch (Exception ignored) { }
                // This process was created exclusively for this scenario. Never touches other IDEs.
                ApplicationManager.getApplication().invokeLater(() ->
                    ((com.intellij.openapi.application.ex.ApplicationEx) ApplicationManager.getApplication()).exit(true, true, false));
            }
        });
    }

    private void scenario() throws Exception {
        check(!ApplicationManager.getApplication().isUnitTestMode(), "must be a real IDE, not test fixture");
        check(!GraphicsEnvironment.isHeadless(), "must have real Swing windows");
        check(project.getBasePath().equals(root.resolve("project").toString()), "isolated project");
        record("IDE " + ApplicationInfo.getInstance().getFullVersion() + "; pid=" + ProcessHandle.current().pid()
            + "; config=" + PathManager.getConfigPath() + "; unitTestMode=false; headless=false");
        SwingUtilities.invokeLater(() -> ShowSettingsUtil.getInstance().showSettingsDialog(project, TaktLspConfigurable.class));
        await(() -> edt(() -> {
            for (Window window : Window.getWindows()) {
                if (!(window instanceof JDialog dialog) || !window.isShowing()) continue;
                for (JPanel panel : descendants(dialog, JPanel.class)) {
                    if (descendants(panel, JButton.class).stream().anyMatch(b -> "Проверить совместимость инструментов".equals(b.getText()))
                        && descendants(panel, TextFieldWithBrowseButton.class).size() == 4) {
                        settingsDialog = dialog;
                        settingsPanel = panel;
                        return true;
                    }
                }
            }
            return false;
        }), "registered Takt Settings dialog");
        apply("good", "совместим.");
        closeSettings();
        run(true);
        run(false);
        lspGraph("initial");
        openSettings();
        for (String kind : List.of("contract2", "old", "missing")) {
            String reason = switch (kind) {
                case "contract2" -> "поддерживается contract=1";
                case "old" -> "совместимость не подтверждена";
                default -> "инструмент не найден";
            };
            apply(kind, reason);
            closeSettings();
            refusedRun(true, kind);
            refusedRun(false, kind);
            refusedLsp(kind);
            openSettings();
        }
        apply("good", "совместим.");
        // Queue overlapping checks: the last Apply must own the final visible result.
        changeAndApply("missing");
        changeAndApply("good");
        await(() -> edt(() -> result().contains("/good/taktc") && !result().contains("не найден")
            && result().split("совместим\\.", -1).length == 4), "latest Apply wins");
        snapshot("restored-settings");
        closeSettings();
        run(true);
        run(false);
        lspGraph("restored");
        record("PASS: Apply path changes, generation ordering and recovery");
    }

    private void openSettings() throws Exception {
        settingsDialog = null;
        SwingUtilities.invokeLater(() -> ShowSettingsUtil.getInstance().showSettingsDialog(project, TaktLspConfigurable.class));
        await(() -> edt(() -> {
            for (Window w : Window.getWindows()) if (w instanceof JDialog d && w.isShowing()) {
                for (JPanel p : descendants(d, JPanel.class))
                    if (descendants(p, TextFieldWithBrowseButton.class).size() == 4
                        && descendants(p, JButton.class).stream().anyMatch(b -> "Проверить совместимость инструментов".equals(b.getText()))) {
                        settingsDialog = d; settingsPanel = p; return true;
                    }
            }
            return false;
        }), "reopen Settings");
    }

    private void apply(String kind, String reason) throws Exception {
        changeAndApply(kind);
        await(() -> edt(() -> {
            String r = result();
            return !r.startsWith("Проверка") && r.contains("/" + kind + "/taktc") && r.contains(reason);
        }), "Apply " + kind);
        String text = edt(this::result);
        for (String binary : List.of("taktc", "takt-sim", "takt-lsp"))
            check(text.contains(root.resolve(kind).resolve(binary).toString()), "path shown: " + binary);
        if (kind.equals("good")) check(text.split("совместим\\.", -1).length == 4, "all tools compatible");
        else {
            check(!text.contains("— совместим."), "no false compatible result");
            check(text.contains("Settings | Tools | Takt Language Server"), "recovery hint");
            if (kind.equals("contract2")) check(text.contains("99.0.0"), "incompatible version shown");
            if (kind.equals("old")) check(text.contains("0.62.2"), "legacy version shown");
        }
        check(TaktLspSettings.Companion.getInstance().getServerPath().equals(root.resolve(kind + "/takt-lsp").toString()), "Apply persisted path");
        Files.writeString(root.resolve("settings-" + kind + ".txt"), text);
        snapshot("settings-" + kind);
        record("PASS: Settings Apply " + kind + "\n" + text);
    }

    private void changeAndApply(String kind) throws Exception {
        edt(() -> { setPaths(kind); return null; });
        await(() -> edt(() -> descendants(settingsDialog, JButton.class).stream()
            .anyMatch(b -> "Apply".equals(b.getText()) && b.isEnabled())), "Settings enables Apply");
        edt(() -> { click("Apply"); return null; });
    }

    private void setPaths(String kind) {
        List<TextFieldWithBrowseButton> fields = descendants(settingsPanel, TextFieldWithBrowseButton.class);
        String[] names = {"takt-lsp", "taktc", "takt-sim"};
        for (int i = 0; i < 3; i++) fields.get(i).setText(root.resolve(kind).resolve(names[i]).toString());
        // Settings checks modified state on IDE activity, rather than on programmatic setText.
        var field = fields.get(0).getTextField();
        Toolkit.getDefaultToolkit().getSystemEventQueue().postEvent(new java.awt.event.MouseEvent(
            field, java.awt.event.MouseEvent.MOUSE_RELEASED, System.currentTimeMillis(), 0, 4, 4, 1, false));
    }
    private String result() {
        return descendants(settingsPanel, JTextArea.class).stream().filter(a -> !a.isEditable()).findFirst().orElseThrow().getText();
    }
    private void click(String name) {
        descendants(settingsDialog, JButton.class).stream().filter(b -> name.equals(b.getText()) && b.isEnabled())
            .findFirst().orElseThrow(() -> new AssertionError("Enabled button missing: " + name)).doClick();
    }
    private void closeSettings() throws Exception {
        edt(() -> { click("OK"); return null; });
        await(() -> edt(() -> !settingsDialog.isShowing()), "close Settings");
    }

    private TaktRunConfiguration configuration(boolean compile) {
        var type = new TaktRunConfigurationType();
        var factory = type.getConfigurationFactories()[compile ? 0 : 1];
        var config = (TaktRunConfiguration) factory.createTemplateConfiguration(project);
        config.setName(compile ? "Scenario Compile" : "Scenario Simulate");
        var options = config.mutableOptions();
        options.filePath = root.resolve("project/model.takt").toString();
        if (compile) { options.target = "c"; options.outputDir = root.resolve("project/generated").toString(); }
        else options.steps = "2";
        return config;
    }

    private void run(boolean compile) throws Exception {
        var config = configuration(compile);
        var finished = new CompletableFuture<Integer>();
        var output = new StringBuffer();
        var connection = project.getMessageBus().connect();
        connection.subscribe(ExecutionManager.EXECUTION_TOPIC, new ExecutionListener() {
            @Override public void processStarting(String id, ExecutionEnvironment env, ProcessHandler handler) {
                if (env.getRunProfile() != config) return;
                handler.addProcessListener(new ProcessAdapter() {
                    @Override public void onTextAvailable(ProcessEvent event, com.intellij.openapi.util.Key type) { output.append(event.getText()); }
                });
            }
            @Override public void processTerminated(String id, ExecutionEnvironment env, ProcessHandler h, int exitCode) {
                if (env.getRunProfile() == config) finished.complete(exitCode);
            }
            @Override public void processNotStarted(String id, ExecutionEnvironment env, Throwable error) {
                if (env.getRunProfile() == config) finished.completeExceptionally(error);
            }
        });
        try {
            edt(() -> {
                var settings = RunManager.getInstance(project).createConfiguration(config, config.getFactory());
                RunManager.getInstance(project).addConfiguration(settings);
                ExecutionEnvironmentBuilder.create(DefaultRunExecutor.getRunExecutorInstance(), settings).buildAndExecute();
                return null;
            });
            check(finished.get(TIMEOUT, TimeUnit.SECONDS) == 0, "run exit 0 " + compile);
            Files.writeString(root.resolve(compile ? "compile.txt" : "simulate.txt"), output);
            if (compile) try (var files = Files.walk(root.resolve("project/generated"))) {
                check(files.anyMatch(p -> p.toString().endsWith(".c")), "C generated through IDE runner");
            }
            else check(!output.isEmpty(), "simulation output");
            record("PASS: real IDE runner " + config.getName() + "; exit=0\n" + output);
        } finally { connection.disconnect(); }
    }

    private void refusedRun(boolean compile, String kind) throws Exception {
        var config = configuration(compile);
        var executor = DefaultRunExecutor.getRunExecutorInstance();
        var env = ExecutionEnvironmentBuilder.create(project, executor, config).build();
        try {
            // Same CommandLineState.execute used by the IDE runner; direct call avoids its modal error UI.
            config.getState(executor, env).execute(executor, env.getRunner());
            throw new AssertionError("Unsupported tool launched " + kind);
        } catch (com.intellij.execution.ExecutionException expected) {
            check(expected.getMessage().contains(root.resolve(kind).toString()), "run refusal path");
            check(expected.getMessage().contains("Settings"), "run refusal remedy");
            record("PASS: IDE run refused " + config.getName() + "/" + kind + ": " + expected.getMessage());
        }
    }

    private void lspGraph(String label) throws Exception {
        var file = LocalFileSystem.getInstance().refreshAndFindFileByPath(root.resolve("project/model.takt").toString());
        check(file != null, "model file exists");
        edt(() -> { FileEditorManager.getInstance(project).openFile(file, true); return null; });
        var psi = com.intellij.openapi.application.ReadAction.compute(() -> PsiManager.getInstance(project).findFile(file));
        var accessor = LanguageServiceAccessor.getInstance(project);
        for (var wrapper : accessor.getStartedServers())
            if (wrapper.getServerDefinition().getId().equals("lamLsp")) wrapper.restart();
        String graph = new TaktLspSchemeGraphSource().request(psi).get(TIMEOUT, TimeUnit.SECONDS);
        check(graph.contains("Idle"), "real LSP graph result");
        Files.writeString(root.resolve("lsp-" + label + ".json"), graph);
        var wrapper = accessor.getStartedServers().stream().filter(w -> w.getServerDefinition().getId().equals("lamLsp")).findFirst().orElseThrow();
        check(wrapper.isActive() && wrapper.getCurrentProcessId() != null, "LSP4IJ process active");
        check(wrapper.getCurrentProcessCommandLine().getFirst().equals(root.resolve("good/takt-lsp").toString()), "configured real server path");
        record("PASS: LSP4IJ initialized, didOpen, takt/graph; pid=" + wrapper.getCurrentProcessId() + "; command=" + wrapper.getCurrentProcessCommandLine());
    }

    private void refusedLsp(String kind) throws Exception {
        var wrapper = LanguageServiceAccessor.getInstance(project).getStartedServers().stream()
            .filter(w -> w.getServerDefinition().getId().equals("lamLsp")).findFirst().orElseThrow();
        wrapper.restart();
        await(() -> wrapper.getServerError() != null, "LSP4IJ refusal " + kind);
        check(!wrapper.isActive(), "incompatible LSP not active");
        var details = new java.io.StringWriter();
        wrapper.getServerError().printStackTrace(new java.io.PrintWriter(details));
        String error = details.toString();
        Files.writeString(root.resolve("lsp-refused-" + kind + ".txt"), error);
        check(error.contains(root.resolve(kind).toString()), "LSP refusal path");
        record("PASS: real LSP4IJ refused " + kind + ": " + error);
        wrapper.stop().get(TIMEOUT, TimeUnit.SECONDS);
    }

    private void snapshot(String name) throws Exception {
        edt(() -> {
            var image = new BufferedImage(settingsDialog.getWidth(), settingsDialog.getHeight(), BufferedImage.TYPE_INT_RGB);
            var graphics = image.createGraphics();
            settingsDialog.paint(graphics);
            graphics.dispose();
            ImageIO.write(image, "png", root.resolve(name + ".png").toFile());
            return null;
        });
    }
    private synchronized void record(String text) {
        try {
            events.add(text);
            Files.writeString(root.resolve("events.txt"), String.join("\n\n", events) + "\n");
        } catch (Exception e) { throw new RuntimeException(e); }
    }
    private static <T> List<T> descendants(Component component, Class<T> type) {
        List<T> result = new ArrayList<>();
        if (type.isInstance(component)) result.add(type.cast(component));
        if (component instanceof Container container)
            for (Component child : container.getComponents()) result.addAll(descendants(child, type));
        return result;
    }
    private static <T> T edt(Callable<T> action) throws Exception {
        if (SwingUtilities.isEventDispatchThread()) return action.call();
        var task = new FutureTask<T>(action);
        SwingUtilities.invokeLater(task);
        return task.get(TIMEOUT, TimeUnit.SECONDS);
    }
    private static void await(Callable<Boolean> condition, String description) throws Exception {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT);
        while (System.nanoTime() < end) {
            if (condition.call()) return;
            Thread.sleep(100);
        }
        throw new AssertionError("Timed out: " + description);
    }
    private static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }
}
