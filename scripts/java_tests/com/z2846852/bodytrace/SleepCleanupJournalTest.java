package com.z2846852.bodytrace;

import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONObject;

public final class SleepCleanupJournalTest {
    private static final String START="{\"kind\":\"feedback_on\",\"offset_ms\":0}\n";
    private static final String CUE="{\"kind\":\"cue\",\"offset_ms\":80,\"parameters\":{\"actualSoundMs\":1}}\n";
    private static final String FLIP="{\"kind\":\"phone_flip\",\"offset_ms\":100}\n";
    interface Checked { void run() throws Exception; }
    private static void denied(Checked action)throws Exception{
        try{action.run();}catch(Exception expected){return;}
        throw new AssertionError("Unverified journal was accepted");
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
            denied(()->SleepCleanupJournal.verify(file.toFile(),current));
            denied(()->SleepCleanupJournal.verify(file.toFile(),nonempty));
            Files.writeString(file,START);
            denied(()->SleepCleanupJournal.verify(file.toFile(),nonempty));
            Files.writeString(file,START+CUE);
            SleepCleanupJournal.verify(file.toFile(),nonempty);
            Files.writeString(file,START+CUE+FLIP);
            current.put("feedback_journal_sha256",SleepCleanupJournal.fingerprint(file.toFile()));
            SleepCleanupJournal.verify(file.toFile(),current);
            Files.writeString(file,START+CUE);
            denied(()->SleepCleanupJournal.verify(file.toFile(),current));
            Files.writeString(file,START+"{\"kind\":");
            denied(()->SleepCleanupJournal.verify(file.toFile(),legacy));
            System.out.println("SleepCleanupJournalTest passed");
        }finally{Files.deleteIfExists(file);Files.deleteIfExists(dir);}
    }
}
