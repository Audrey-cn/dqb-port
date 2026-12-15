// Decompiles selected functions of the analysed IL2CPP GameAssembly to C pseudo-code files.
// Run AFTER Il2CppLabel.java so that names appear in the output.
//
// Headless usage:
//   analyzeHeadless <projectDir> DQB -process GameAssembly.dll -noanalysis \
//       -scriptPath pipeline/tools/ghidra -postScript DecompileTo.java <outDir> <selector>...
//
// A selector is either an RVA such as 0x656DD0 (the function containing that address) or a
// plain text fragment (every function whose name contains it, e.g. "BiomeMap$$").
//
// Everything the script reports is ALSO written to <outDir>/_decompile.log: when the project
// path contains non-ASCII characters Ghidra's logging fails to initialise and console output
// from scripts is lost. analyzeHeadless likewise exits 0 even when a script fails.
import ghidra.app.decompiler.DecompInterface;
import ghidra.app.decompiler.DecompileOptions;
import ghidra.app.decompiler.DecompileResults;
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.Function;
import ghidra.program.model.listing.FunctionIterator;

import java.io.File;
import java.io.PrintWriter;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

public class DecompileTo extends GhidraScript {
    private static final int TIMEOUT_SECONDS = 180;

    private final List<String> logLines = new ArrayList<>();

    private void log(String line) {
        println(line);
        logLines.add(line);
    }

    @Override
    public void run() throws Exception {
        String[] args = getScriptArgs();
        File outDir = args.length > 0 ? new File(args[0]) : new File(System.getProperty("java.io.tmpdir"), "dqb-decompile");
        outDir.mkdirs();
        try {
            if (args.length < 2) {
                log("ERROR usage: DecompileTo.java <outDir> <rva|nameFragment>...");
                return;
            }
            decompile(args, outDir);
        } catch (Exception e) {
            log("ERROR " + e);
            for (StackTraceElement element : e.getStackTrace()) {
                log("    at " + element);
            }
        } finally {
            try (PrintWriter writer = new PrintWriter(new File(outDir, "_decompile.log"), "UTF-8")) {
                for (String line : logLines) {
                    writer.println(line);
                }
            }
        }
    }

    private void decompile(String[] args, File outDir) throws Exception {
        Set<Function> targets = new LinkedHashSet<>();
        Address base = currentProgram.getImageBase();
        for (int i = 1; i < args.length; i++) {
            String selector = args[i];
            if (selector.startsWith("0x") || selector.startsWith("0X")) {
                Address address = base.add(Long.decode(selector));
                Function function = getFunctionContaining(address);
                if (function == null) {
                    log("ERROR no function at " + address + " (selector " + selector + ")");
                } else {
                    targets.add(function);
                    log("selector " + selector + " -> " + function.getName() + " @ " + function.getEntryPoint());
                }
                continue;
            }
            FunctionIterator all = currentProgram.getFunctionManager().getFunctions(true);
            long matched = 0;
            for (Function function : all) {
                if (function.getName().contains(selector)) {
                    targets.add(function);
                    matched++;
                }
            }
            log("selector \"" + selector + "\" matched " + matched + " function(s)");
        }

        DecompInterface decompiler = new DecompInterface();
        decompiler.setOptions(new DecompileOptions());
        decompiler.openProgram(currentProgram);
        int written = 0;
        for (Function function : targets) {
            DecompileResults result = decompiler.decompileFunction(function, TIMEOUT_SECONDS, monitor);
            String code = result.decompileCompleted()
                    ? result.getDecompiledFunction().getC()
                    : "// decompile failed: " + result.getErrorMessage();
            long rva = function.getEntryPoint().subtract(base);
            String safeName = function.getName().replaceAll("[^A-Za-z0-9_$.]", "_");
            File out = new File(outDir, String.format("rva_%X_%s.c", rva, safeName));
            try (PrintWriter writer = new PrintWriter(out, "UTF-8")) {
                writer.println("// " + function.getName() + "  @ " + function.getEntryPoint()
                        + "  (RVA 0x" + Long.toHexString(rva) + ", "
                        + function.getBody().getNumAddresses() + " bytes)");
                writer.println();
                writer.println(code);
            }
            log("wrote " + out.getName() + " (" + function.getBody().getNumAddresses() + " bytes"
                    + (result.decompileCompleted() ? "" : ", DECOMPILE FAILED: " + result.getErrorMessage()) + ")");
            written++;
        }
        decompiler.dispose();
        log("DecompileTo finished: wrote " + written + " file(s) to " + outDir.getAbsolutePath());
    }
}
