package com.z2846852.bodytrace;

import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONObject;

public final class SleepCleanupJournalTest {
    private static final String START="{\"kind\":\"feedback_on\",\"offset_ms\":0}\n";
    private static final String CUE="{\"kind\":\"cue\",\"offset_ms\":80,\"parameters\":{\"actualSoundMs\":1}}\n";
    private static final String FLIP="{\"kind\":\"phone_flip\",\"offset_ms\":100}\n";
    interface Checked { void run() throws Exception; }
    private static void denied(Class<? extends Exception> expected,Path file,String reason,Checked action)throws Exception{
        // Only the expected evidence failure is a pass. An incidental exception
        // (for example, wrong test path or an unrelated runtime bug) must surface.
        byte[] original=Files.exists(file)?Files.readAllBytes(file):null;
        try{action.run();}catch(Exception failure){
            if(!expected.isInstance(failure))throw failure;
            byte[] after=Files.exists(file)?Files.readAllBytes(file):null;
            if(!java.util.Arrays.equals(original,after))throw new AssertionError(reason+": verify changed the journal");
            return;
        }
        throw new AssertionError(reason+": unverified journal was accepted");
    }
    public static void main(String[] args)throws Exception{
        Path dir=Files.createTempDirectory("sleep-cleanup-journal-test");
        Path file=dir.resolve("events.jsonl");
        try{
            JSONObject legacy=new JSONObject();
            JSONObject current=new JSONObject().put("feedback_journal_version",1);
            JSONObject nonempty=new JSONObject().put("feedback_report_v1",
                new JSONObject().put("journal_present",true).put("event_counts",new JSONObject().put("cue",1)));
            SleepCleanupJournal.verify(file.toFile(),legacy);
            denied(IllegalStateException.class,file,"missing or changed committed journal",()->SleepCleanupJournal.verify(file.toFile(),current));
            denied(IllegalStateException.class,file,"recorded cue count not supported",()->SleepCleanupJournal.verify(file.toFile(),nonempty));
            Files.writeString(file,START);
            denied(IllegalStateException.class,file,"recorded cue count not supported",()->SleepCleanupJournal.verify(file.toFile(),nonempty));
            Files.writeString(file,START+CUE);
            SleepCleanupJournal.verify(file.toFile(),nonempty);
            Files.writeString(file,START+CUE+FLIP);
            current.put("feedback_journal_sha256",SleepCleanupJournal.fingerprint(file.toFile()));
            SleepCleanupJournal.verify(file.toFile(),current);
            JSONObject claimsMore=new JSONObject().put("snore_metrics",new JSONObject().put("sound_count",2));
            denied(IllegalStateException.class,file,"unverified stimulation count",()->SleepCleanupJournal.verify(file.toFile(),claimsMore));
            JSONObject incomplete=new JSONObject().put("feedback_journal_incomplete",true);
            denied(IllegalStateException.class,file,"incomplete flag even with valid rows",()->SleepCleanupJournal.verify(file.toFile(),incomplete));
            Files.writeString(file,CUE);
            denied(IllegalStateException.class,file,"journal has no start marker",()->SleepCleanupJournal.verify(file.toFile(),
                new JSONObject().put("feedback_journal_version",1)));
            Files.writeString(file,START+CUE);
            denied(IllegalStateException.class,file,"missing or changed committed journal",()->SleepCleanupJournal.verify(file.toFile(),current));
            Files.writeString(file,START+"{\"kind\":");
            denied(org.json.JSONException.class,file,"truncated JSON row",()->SleepCleanupJournal.verify(file.toFile(),legacy));
            Files.write(file,new byte[]{(byte)0xc3,(byte)0x28});
            denied(java.nio.charset.CharacterCodingException.class,file,"malformed UTF-8",()->SleepCleanupJournal.verify(file.toFile(),legacy));
            System.out.println("SleepCleanupJournalTest passed (fail closed, no mutations)");
        }finally{Files.deleteIfExists(file);Files.deleteIfExists(dir);}
    }
}
