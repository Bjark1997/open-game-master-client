package com.opendungeonmaster.app;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/**
 * Recordings shared to the app (SharedRecordings), for the page:
 * mobile/src/share-in-core.ts turns them into the sources the server's
 * Add a session dialog uploads (odmShell.takeSharedRecordings).
 *
 * pending()                         -> { batch: Batch | null }
 * read({ batch, index, offset, length }) -> { data: base64 }
 * release({ batch })
 * events: shared { batch }   a share arrived, or its copy finished or failed
 *
 * Batch: { id, state: "copying" | "ready" | "failed", error?, tooMany,
 *          files: [{ index, name, mime, size, lastModified }] }
 */
@CapacitorPlugin(name = "OdmShareIn")
public class ShareInPlugin extends Plugin {

    // A piece the page asks for at once: small enough that its base64 is an
    // easy message over the bridge.
    private static final int MAX_READ = 4 * 1024 * 1024;

    @Override
    public void load() {
        SharedRecordings.setListener(batch -> notifyListeners("shared", wrap(batch), true));
        new Thread(() -> SharedRecordings.sweepOld(getContext()), "odm-shared-sweep").start();
    }

    @Override
    protected void handleOnDestroy() {
        SharedRecordings.setListener(null);
    }

    private static JSObject wrap(JSONObject batch) {
        JSObject result = new JSObject();
        try {
            synchronized (SharedRecordings.class) {
                result.put("batch", batch == null ? JSONObject.NULL : new JSObject(batch.toString()));
            }
        } catch (Exception error) {
            result.put("batch", JSONObject.NULL);
        }
        return result;
    }

    @PluginMethod
    public void pending(PluginCall call) {
        call.resolve(wrap(SharedRecordings.pending(getContext())));
    }

    @PluginMethod
    public void read(PluginCall call) {
        String batch = call.getString("batch", "");
        Integer index = call.getInt("index");
        Double offset = call.getDouble("offset");
        Integer length = call.getInt("length");
        if (batch == null || batch.isEmpty() || index == null || offset == null || length == null || length <= 0 || length > MAX_READ) {
            call.reject("Ask for a piece of a shared recording by its share, file, offset and length.");
            return;
        }
        getBridge().execute(() -> {
            try {
                byte[] bytes = SharedRecordings.read(getContext(), batch, index, offset.longValue(), length);
                JSObject result = new JSObject();
                result.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
                call.resolve(result);
            } catch (Exception error) {
                String message = error.getMessage();
                call.reject(message == null || message.isEmpty() ? "The shared recording could not be read." : message);
            }
        });
    }

    @PluginMethod
    public void release(PluginCall call) {
        String batch = call.getString("batch", "");
        if (batch != null && !batch.isEmpty()) {
            getBridge().execute(() -> SharedRecordings.release(getContext(), batch));
        }
        call.resolve();
    }
}
