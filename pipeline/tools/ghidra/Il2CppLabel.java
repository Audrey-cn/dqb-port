// Labels an analysed IL2CPP GameAssembly with the names from Il2CppDumper's script.json.
// Java port of Il2CppDumper v6.7.46 ghidra.py (Ghidra 12 ships no Jython, so Python scripts
// are unusable there). Creates functions for every listed address, names methods, and
// annotates string literals and metadata usages with comments.
//
// Headless usage:
//   analyzeHeadless <projectDir> DQB -process GameAssembly.dll -noanalysis \
//       -scriptPath pipeline/tools/ghidra -postScript Il2CppLabel.java <path/to/script.json>
//
// NOTE: analyzeHeadless exits 0 even when a script fails; check the log for "SCRIPT ERROR".
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.Function;
import ghidra.program.model.symbol.SourceType;

import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

public class Il2CppLabel extends GhidraScript {
    private static final SourceType USER = SourceType.USER_DEFINED;

    private Address at(JsonObject entry, String key) {
        // Addresses in script.json are strings such as "0x180123456", relative to the image base.
        return currentProgram.getImageBase().add(Long.decode(entry.get(key).getAsString()));
    }

    private long labelAll(JsonObject data, String field, String stage) throws Exception {
        JsonElement element = data.get(field);
        if (element == null) {
            return 0;
        }
        var entries = element.getAsJsonArray();
        monitor.initialize(entries.size(), stage);
        long done = 0;
        for (JsonElement item : entries) {
            JsonObject entry = item.getAsJsonObject();
            String name = entry.get("Name").getAsString().replace(' ', '-');
            createLabel(at(entry, "Address"), name, true, USER);
            monitor.incrementProgress(1);
            done++;
        }
        return done;
    }

    @Override
    public void run() throws Exception {
        String[] args = getScriptArgs();
        String path = args.length > 0
                ? args[0]
                : askFile("script.json from Il2CppDumper", "Open").getAbsolutePath();
        JsonObject data = JsonParser.parseReader(
                new InputStreamReader(new FileInputStream(path), StandardCharsets.UTF_8)).getAsJsonObject();

        long methods = labelAll(data, "ScriptMethod", "Methods");

        long strings = 0;
        JsonElement stringElement = data.get("ScriptString");
        if (stringElement != null) {
            var entries = stringElement.getAsJsonArray();
            monitor.initialize(entries.size(), "Strings");
            int index = 1;
            for (JsonElement item : entries) {
                JsonObject entry = item.getAsJsonObject();
                Address address = at(entry, "Address");
                String value = entry.get("Value").getAsString();
                createLabel(address, "StringLiteral_" + index++, true, USER);
                setEOLComment(address, value);
                monitor.incrementProgress(1);
                strings++;
            }
        }

        long metadata = labelAll(data, "ScriptMetadata", "Metadata");
        long metadataMethods = labelAll(data, "ScriptMetadataMethod", "Metadata Methods");

        long functions = 0;
        JsonElement addressElement = data.get("Addresses");
        if (addressElement != null) {
            var entries = addressElement.getAsJsonArray();
            monitor.initialize(entries.size(), "Addresses");
            for (int i = 0; i < entries.size() - 1; i++) {
                Address start = currentProgram.getImageBase().add(Long.decode(entries.get(i).getAsString()));
                if (getFunctionAt(start) == null && createFunction(start, null) != null) {
                    functions++;
                }
                monitor.incrementProgress(1);
            }
        }

        println("Il2CppLabel finished: methods=" + methods + " strings=" + strings + " metadata=" + metadata
                + " metadataMethods=" + metadataMethods + " newFunctions=" + functions);
    }
}
