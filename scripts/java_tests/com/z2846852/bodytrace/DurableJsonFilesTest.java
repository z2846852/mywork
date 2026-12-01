package com.z2846852.bodytrace;
import java.io.File;
import java.nio.file.Files;
import java.util.Arrays;
public final class DurableJsonFilesTest {
    static void check(boolean b,String s){if(!b)throw new AssertionError(s);}
    public static void main(String[] args)throws Exception{
        File dir=Files.createTempDirectory("durable-json").toFile();
        try{
            for(String name:new String[]{"2026-12-01.json","2026-12-01.json.bak","2026-12-02.json.bak","2026-12-03.json.new","notes.txt"})Files.writeString(new File(dir,name).toPath(),"fixture");
            File[] found=DurableJsonFiles.list(dir,"\\d{4}-\\d{2}-\\d{2}\\.json");
            check(Arrays.equals(Arrays.stream(found).map(File::getName).toArray(String[]::new),new String[]{"2026-12-01.json","2026-12-02.json"}),"backup-only recovered, duplicate and unfinished writes excluded");
            check(DurableJsonFiles.hasCommittedFile(found[1]),"legacy backup exists");
            check(!DurableJsonFiles.hasCommittedFile(new File(dir,"2026-12-03.json")),"uncommitted new not accepted");
            check(DurableJsonFiles.recoveredDuration(0,30000,42)==42000,"known lower bound");
            check(DurableJsonFiles.recoveredDuration(0,0,0)==0,"unknown remains unknown");
            check(DurableJsonFiles.recoveredDuration(90000,30000,42)==90000,"never reduce known duration");
        }finally{for(File f:dir.listFiles())f.delete();dir.delete();}
        System.out.println("Durable JSON discovery and interrupted duration passed");
    }
}
