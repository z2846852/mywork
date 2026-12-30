package com.z2846852.bodytrace;

import java.io.File;
import java.nio.file.Files;
import java.util.Arrays;

/** Tests the production Java streaming decoder using Python-produced fixtures. */
public final class ApkDeltaPatchTest {
    private static void check(boolean yes,String message){
        if(!yes)throw new AssertionError(message);
    }
    private static void rejectPatch(File base,File patch,File output,String label)throws Exception{
        boolean rejected=false;
        try{ApkDeltaPatch.apply(base,patch,output);}
        catch(SecurityException|java.io.IOException expected){rejected=true;}
        check(rejected,label+": invalid patch accepted");
        check(!output.exists(),label+": invalid patch left an installable file");
    }
    public static void main(String[] args)throws Exception{
        File base=new File("build/delta_test");
        File original=new File(base,"old.apk");
        File expected=new File(base,"new.apk");
        File patch=new File(base,"update.btpatch");
        File output=new File(base,"restored.apk");
        Files.deleteIfExists(output.toPath());
        ApkDeltaPatch.apply(original,patch,output);
        check(Arrays.equals(Files.readAllBytes(expected.toPath()),
            Files.readAllBytes(output.toPath())),"Java reconstructed APK bytes differ");
        check(ApkDeltaPatch.sha256(output).equals(ApkDeltaPatch.sha256(expected)),
            "SHA256 mismatch");
        Files.deleteIfExists(output.toPath());
        rejectPatch(original,new File(base,"bad.btpatch"),output,"corrupted patch");
        // Mutate the independently produced, valid fixture. Do not rely on a
        // Java/Python parser sharing the same interpretation of a malformed stream.
        java.nio.file.Path cases=Files.createTempDirectory("bodytrace-apk-negative");
        File candidate=cases.resolve("invalid.btpatch").toFile();
        File wrongBase=cases.resolve("wrong.apk").toFile();
        try{
            byte[] data=Files.readAllBytes(patch.toPath());
            check(data.length>88&&data[data.length-1]=='E',"valid fixture has an explicit terminator");
            Files.write(candidate.toPath(),Arrays.copyOf(data,data.length-1));
            rejectPatch(original,candidate,output,"missing end command");
            Files.write(candidate.toPath(),Arrays.copyOf(data,data.length+1));
            rejectPatch(original,candidate,output,"trailing byte after end command");
            Files.write(candidate.toPath(),Arrays.copyOf(data,7));
            rejectPatch(original,candidate,output,"truncated header");
            byte[] wrongMagic=data.clone();wrongMagic[0]^=1;
            Files.write(candidate.toPath(),wrongMagic);
            rejectPatch(original,candidate,output,"wrong format");
            byte[] source=Files.readAllBytes(original.toPath());source[0]^=1;
            Files.write(wrongBase.toPath(),source);
            rejectPatch(wrongBase,patch,output,"same-length wrong base hash");
            // An already-existing file belongs to the caller: fail without
            // deleting or replacing it even if a valid patch is presented.
            byte[] sentinel={42,14,7};
            Files.write(output.toPath(),sentinel);
            boolean refused=false;
            try{ApkDeltaPatch.apply(original,patch,output);}
            catch(IllegalStateException expectedRejection){refused=true;}
            check(refused&&Arrays.equals(sentinel,Files.readAllBytes(output.toPath())),
                "existing output must never be overwritten");
        }finally{
            Files.deleteIfExists(output.toPath());
            Files.deleteIfExists(candidate.toPath());
            Files.deleteIfExists(wrongBase.toPath());
            Files.deleteIfExists(cases);
        }
        System.out.println("ApkDeltaPatchTest passed (byte-identical, malformed streams, wrong base, no output overwrite)");
    }
}
