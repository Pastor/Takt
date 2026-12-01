package org.takt.palette.scenario;

import com.google.gson.*;
import com.intellij.openapi.application.*;
import com.intellij.openapi.editor.*;
import com.intellij.openapi.editor.colors.*;
import com.intellij.openapi.editor.markup.*;
import com.intellij.openapi.fileEditor.FileEditorManager;
import com.intellij.openapi.options.ShowSettingsUtil;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.startup.StartupActivity;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.psi.PsiManager;
import com.redhat.devtools.lsp4ij.LanguageServiceAccessor;
import org.eclipse.lsp4j.*;
import org.takt.intellij.highlight.*;
import org.takt.intellij.lsp.*;
import java.awt.*;
import java.nio.file.*;
import java.util.*;
import java.util.List;
import java.util.concurrent.*;
import javax.swing.*;

/** Test-only plugin; never packaged in the Takt distribution. */
public final class PaletteScenario implements StartupActivity.DumbAware {
    private Path root;
    private Project project;
    private JDialog dialog;
    private JComboBox<?> combo;
    private final List<String> events = new ArrayList<>();
    private static final long TIMEOUT = 45;

    @Override public void runActivity(Project project) {
        String path = System.getProperty("takt.palette.scenario");
        if (path == null) return;
        root = Path.of(path);
        this.project = project;
        if (!PathManager.getConfigPath().equals(root.resolve("config").toString()) ||
            !project.getBasePath().equals(root.resolve("project").toString())) throw new IllegalStateException("Isolation failed");
        com.intellij.util.concurrency.AppExecutorUtil.getAppExecutorService().execute(() -> {
            int code = 1;
            try { runScenario(); code = 0; record("PASS complete"); }
            catch (Throwable failure) {
                record("FAIL " + failure);
                try {
                    var text = new java.io.StringWriter(); failure.printStackTrace(new java.io.PrintWriter(text));
                    Files.writeString(root.resolve("failure.txt"), text.toString());
                } catch (Exception ignored) { }
            } finally {
                try { Files.writeString(root.resolve("exit-code-" + System.getProperty("takt.palette.phase")), "" + code); }
                catch (Exception ignored) { }
                ApplicationManager.getApplication().invokeLater(() ->
                    ((com.intellij.openapi.application.ex.ApplicationEx) ApplicationManager.getApplication()).exit(true, true, false));
            }
        });
    }

    private void runScenario() throws Exception {
        check(!GraphicsEnvironment.isHeadless() && !ApplicationManager.getApplication().isUnitTestMode(), "real windowed IDE");
        record("IDE=" + ApplicationInfo.getInstance().getFullVersion() + " build=" + ApplicationInfo.getInstance().getBuild() +
            " config=" + PathManager.getConfigPath() + " pid=" + ProcessHandle.current().pid());
        var settings = TaktPaletteSettings.Companion.getInstance();
        boolean restart = "restart".equals(System.getProperty("takt.palette.phase"));
        check(settings.getPaletteId().equals(restart ? "b" : "c"), "initial persisted choice");
        if (restart) { record("PASS B survived real process restart"); return; }
        TaktLspSettings.Companion.getInstance().setServerPath(System.getProperty("takt.palette.lsp"));
        var virtualFile = edt(() -> LocalFileSystem.getInstance().refreshAndFindFileByNioFile(root.resolve("project/roles.takt")));
        var psi = ReadAction.compute(() -> PsiManager.getInstance(project).findFile(virtualFile));
        edt(() -> { FileEditorManager.getInstance(project).openFile(virtualFile, true); return null; });
        var servers = LanguageServiceAccessor.getInstance(project).getLanguageServers(psi,
            wrapper -> wrapper.getServerDefinition().getId().equals("lamLsp"), null).get(TIMEOUT, TimeUnit.SECONDS);
        check(!servers.isEmpty(), "LSP4IJ connected");
        var item = servers.getFirst();
        var legend = item.getServerWrapper().getServerCapabilitiesSync().getSemanticTokensProvider().getLegend();
        check(legend.getTokenTypes().get(10).equals("parameter"), "fresh parameter legend");
        check(legend.getTokenModifiers().equals(List.of("declaration", "readonly", "port", "input", "output", "inout")), "fresh modifiers");
        var tokens = item.getServer().getTextDocumentService().semanticTokensFull(new SemanticTokensParams(
            new TextDocumentIdentifier(virtualFile.getUrl()))).get(TIMEOUT, TimeUnit.SECONDS);
        Files.writeString(root.resolve("real-lsp.json"), new GsonBuilder().setPrettyPrinting().create().toJson(tokens));
        var provider = new TaktSemanticTokensColorsProvider();
        var roles = new HashSet<String>();
        for (int i = 0; i < tokens.getData().size(); i += 5) {
            String type = legend.getTokenTypes().get(tokens.getData().get(i + 3));
            int bits = tokens.getData().get(i + 4);
            var modifiers = new ArrayList<String>();
            for (int bit = 0; bit < legend.getTokenModifiers().size(); bit++)
                if ((bits & (1 << bit)) != 0) modifiers.add(legend.getTokenModifiers().get(bit));
            var key = provider.getTextAttributesKey(type, modifiers, psi);
            check(key != null, "real consumer key " + type);
            roles.add(key.getExternalName());
        }
        check(roles.containsAll(List.of("TAKT_PORT", "TAKT_CONSTANT", "TAKT_PARAMETER", "TAKT_TYPE", "TAKT_CLASS", "TAKT_FUNCTION")), "real semantic roles " + roles);
        record("PASS actual LSP4IJ + fresh server " + item.getServerWrapper().getCurrentProcessCommandLine() + " tokens=" + tokens.getData().size()/5 + " keys=" + roles);
        openSettings();
        edt(() -> { combo.setSelectedIndex(0); return null; });
        check(settings.getPaletteId().equals("c"), "editing does not apply");
        click("Cancel");
        check(settings.getPaletteId().equals("c"), "native Cancel");
        openSettings();
        edt(() -> { combo.setSelectedIndex(0); return null; }); click("Apply");
        await(() -> settings.getPaletteId().equals("a"), "native Apply A");
        click("OK");
        record("PASS native Apply/OK/Cancel");
        var manager = EditorColorsManager.getInstance();
        var original = manager.getGlobalScheme();
        var commonKey = com.intellij.openapi.editor.DefaultLanguageHighlighterColors.KEYWORD;
        var common = original.getAttributes(commonKey).clone();
        var asset = JsonParser.parseString(Files.readString(root.resolve("syntax-palettes.json"))).getAsJsonObject();
        var output = new JsonArray();
        for (boolean dark : new boolean[]{false, true}) {
            var base = manager.getScheme(dark ? "Darcula" : "Default");
            check(base != null, "built-in scheme");
            var scheme = (EditorColorsScheme) base.clone();
            scheme.setName("TAKT-773 " + (dark ? "dark" : "light"));
            edt(() -> { manager.setGlobalScheme(scheme); return null; });
            for (String id : List.of("a", "b", "c")) {
                openSettings();
                edt(() -> { combo.setSelectedIndex(List.of("a", "b", "c").indexOf(id)); return null; });
                click("Apply"); click("OK");
                var palette = new JsonObject(); palette.addProperty("id", id); palette.addProperty("dark", dark);
                for (var descriptor : new TaktColorSettingsPage().getAttributeDescriptors()) {
                    var key = descriptor.getKey();
                    if (key == TaktHighlighterColors.BAD_CHARACTER) continue;
                    int rgb = scheme.getAttributes(key).getForegroundColor().getRGB() & 0xffffff;
                    palette.addProperty(key.getExternalName(), String.format("#%06x", rgb));
                }
                String expected = "";
                for (var p : asset.getAsJsonArray("palettes")) if (p.getAsJsonObject().get("id").getAsString().equals(id))
                    expected = p.getAsJsonObject().getAsJsonObject(dark ? "dark" : "light").get("keyword").getAsString();
                check(palette.get("TAKT_KEYWORD").getAsString().equals(expected), "actual scheme palette default");
                output.add(palette);
                record("PASS actual editor colors " + id + " dark=" + dark);
            }
            var explicit = new TextAttributes(); explicit.setForegroundColor(java.awt.Color.RED);
            scheme.setAttributes(TaktHighlighterColors.KEYWORD, explicit);
            settings.setPaletteId("a");
            check(scheme.getAttributes(TaktHighlighterColors.KEYWORD).getForegroundColor().equals(java.awt.Color.RED), "manual override wins");
        }
        Files.writeString(root.resolve("colors.json"), new GsonBuilder().setPrettyPrinting().create().toJson(output));
        check(original.getAttributes(commonKey).equals(common), "foreign language key unchanged");
        edt(() -> { manager.setGlobalScheme(original); return null; });
        openSettings(); edt(() -> { combo.setSelectedIndex(1); return null; }); click("Apply"); click("OK");
        check(settings.getPaletteId().equals("b"), "final B for restart");
        record("PASS foreign colors and custom overrides; profile ends with B");
    }

    private void openSettings() throws Exception {
        dialog = null; combo = null;
        ApplicationManager.getApplication().invokeLater(() -> ShowSettingsUtil.getInstance().showSettingsDialog(project, TaktPaletteConfigurable.class));
        await(() -> edt(() -> {
            for (Window w : Window.getWindows()) if (w instanceof JDialog d && d.isShowing())
                for (JComboBox<?> c : descendants(d, JComboBox.class)) if (c.getItemCount() == 3 && "C · Медная".equals(c.getItemAt(2))) {
                    dialog = d; combo = c; return true;
                }
            return false;
        }), "registered native Settings");
    }

    private void click(String text) throws Exception {
        edt(() -> { var button = descendants(dialog, JButton.class).stream().filter(b -> text.equals(b.getText())).findFirst().orElseThrow();
            if (text.equals("Apply") && !button.isEnabled()) return null;
            check(button.isEnabled(), "native button enabled " + text); button.doClick(); return null; });
        if (!text.equals("Apply")) await(() -> edt(() -> !dialog.isShowing()), "native dialog closed");
    }
    private static <T> List<T> descendants(Component c, Class<T> kind) {
        var out = new ArrayList<T>(); if (kind.isInstance(c)) out.add(kind.cast(c));
        if (c instanceof Container p) for (var child : p.getComponents()) out.addAll(descendants(child, kind)); return out;
    }
    private static <T> T edt(Callable<T> action) throws Exception {
        var future = new FutureTask<T>(action); SwingUtilities.invokeLater(future); return future.get(TIMEOUT, TimeUnit.SECONDS);
    }
    private static void await(Callable<Boolean> condition, String label) throws Exception {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT);
        while (System.nanoTime() < end) { if (condition.call()) return; Thread.sleep(100); }
        throw new AssertionError("Timeout: " + label);
    }
    private static void check(boolean ok, String label) { if (!ok) throw new AssertionError(label); }
    private synchronized void record(String text) {
        try { events.add(text); Files.writeString(root.resolve("events-" + System.getProperty("takt.palette.phase") + ".txt"), String.join("\n", events) + "\n"); }
        catch (Exception e) { throw new RuntimeException(e); }
    }
}
