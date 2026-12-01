package com.z2846852.bodytrace;
import java.io.File;
import java.util.TreeMap;
import java.util.regex.Pattern;
/** Discover committed AtomicFile base files, including legacy backup-only files. */
final class DurableJsonFiles {
    static boolean hasCommittedFile(File file){return file.isFile()||new File(file.getPath()+".bak").isFile();}
    static File[] list(File dir,String regex){
        File[] entries=dir.listFiles();
        if(entries==null)return null;
        Pattern pattern=Pattern.compile(regex);
        TreeMap<String,File> found=new TreeMap<>();
        for(File entry:entries){
            if(!entry.isFile())continue;
            String name=entry.getName();
            if(name.endsWith(".bak"))name=name.substring(0,name.length()-4);
            if(pattern.matcher(name).matches())found.put(name,new File(dir,name));
        }
        return found.values().toArray(new File[0]);
    }
    static long recoveredDuration(long existing,long checkpoint,int traceSeconds){
        return Math.max(Math.max(0,existing),Math.max(checkpoint,Math.max(0,traceSeconds)*1000L));
    }
}
