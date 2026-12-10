package app.cash.quickjs;

import org.mozilla.javascript.Context;
import org.mozilla.javascript.NativeArray;
import org.mozilla.javascript.ScriptableObject;
import org.mozilla.javascript.Undefined;
import org.mozilla.javascript.ConsString;

import java.io.Closeable;

/**
 * Stand-in for app.cash.quickjs (used by some extensions to run a site's JavaScript),
 * backed by Mozilla Rhino. Scripts come from websites, so they run with safe standard
 * objects only: no access to Java classes, files or the network.
 */
public final class QuickJs implements Closeable {
    private Context cx;
    private ScriptableObject scope;

    public static QuickJs create() {
        return new QuickJs();
    }

    public QuickJs() {
        cx = Context.enter();
        cx.setLanguageVersion(Context.VERSION_ES6);
        cx.setInterpretedMode(true);
        cx.setClassShutter(className -> false); // no Java classes reachable from scripts
        cx.setInstructionObserverThreshold(100_000);
        scope = cx.initSafeStandardObjects();
    }

    public Object evaluate(String script, String fileName) {
        try {
            return translate(cx.evaluateString(scope, script, fileName == null ? "script" : fileName, 1, null));
        } catch (Exception e) {
            throw new QuickJsException(e.getMessage(), e);
        }
    }

    public Object evaluate(String script) {
        return evaluate(script, "script");
    }

    private static Object translate(Object v) {
        if (v == null || v instanceof Undefined) return null;
        if (v instanceof ConsString) return v.toString();
        if (v instanceof Double d) {
            if (d == Math.rint(d) && !Double.isInfinite(d)) {
                if (d >= Integer.MIN_VALUE && d <= Integer.MAX_VALUE) return d.intValue();
                return d.longValue();
            }
            return d;
        }
        if (v instanceof NativeArray arr) {
            int n = (int) arr.getLength();
            if (n == 0) return new int[0];
            Object first = translate(arr.get(0));
            if (first instanceof Boolean) {
                boolean[] out = new boolean[n];
                for (int i = 0; i < n; i++) out[i] = Boolean.TRUE.equals(translate(arr.get(i)));
                return out;
            }
            if (first instanceof Integer) {
                int[] out = new int[n];
                for (int i = 0; i < n; i++) out[i] = ((Number) translate(arr.get(i))).intValue();
                return out;
            }
            if (first instanceof Number) {
                double[] out = new double[n];
                for (int i = 0; i < n; i++) out[i] = ((Number) translate(arr.get(i))).doubleValue();
                return out;
            }
            if (first instanceof String) {
                String[] out = new String[n];
                for (int i = 0; i < n; i++) out[i] = String.valueOf(translate(arr.get(i)));
                return out;
            }
            Object[] out = new Object[n];
            for (int i = 0; i < n; i++) out[i] = translate(arr.get(i));
            return out;
        }
        return v;
    }

    public byte[] compile(String sourceCode, String fileName) {
        return sourceCode.getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    public Object execute(byte[] bytecode) {
        return evaluate(new String(bytecode, java.nio.charset.StandardCharsets.UTF_8));
    }

    /** Exposing Java objects to page scripts is not supported in the sandbox. */
    public <T> void set(String name, Class<T> type, T object) {
        throw new QuickJsException("QuickJs.set is not supported by Tachiyomi Web's runner", null);
    }

    @Override
    public void close() {
        if (cx != null) {
            Context.exit();
            cx = null;
            scope = null;
        }
    }
}
