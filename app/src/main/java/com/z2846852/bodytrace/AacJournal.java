package com.z2846852.bodytrace;

import java.io.*;
import java.nio.ByteBuffer;
import java.util.zip.CRC32;

/**
 * Device-private, append-only shadow of the encoder output. An MP4 writer can
 * die before it emits moov; these AAC-LC access units don't depend on moov.
 * One write per frame (no userspace buffering); fsync every ~5s and on close.
 * Version 1 is exclusively 16 kHz mono AAC-LC, 1024 samples per access unit.
 */
final class AacJournal implements Closeable {
    static final int SAMPLE_RATE=16000, SAMPLES=1024, MAX_FRAME=8192;
    static final long FRAME_US=SAMPLES*1_000_000L/SAMPLE_RATE;
    private static final int MAGIC=0x41414331, HEADER=12;
    private final FileOutputStream output;
    private final ByteBuffer packet=ByteBuffer.allocate(HEADER+MAX_FRAME);
    private final CRC32 crc=new CRC32();
    private int unsynced;

    AacJournal(File file)throws IOException { output=new FileOutputStream(file,true); }

    void write(ByteBuffer buffer)throws IOException {
        int length=buffer.remaining();
        if(length<=0||length>MAX_FRAME)throw new IOException("AAC 帧长度无效");
        packet.clear();
        packet.position(HEADER);
        packet.put(buffer.duplicate());
        crc.reset();
        crc.update(packet.array(),HEADER,length);
        packet.putInt(0,MAGIC).putInt(4,length).putInt(8,(int)crc.getValue());
        output.write(packet.array(),0,HEADER+length);
        if(++unsynced>=78){output.getFD().sync();unsynced=0;}
    }

    @Override public void close()throws IOException {
        try{output.getFD().sync();}finally{output.close();}
    }

    interface Sink { void frame(byte[] data,int size,long ptsUs)throws Exception; }

    static final class Scan {
        final long frames, durationMs, bytes, length;
        final boolean torn;
        Scan(long frames,long bytes,long length){
            this.frames=frames;
            this.durationMs=frames*FRAME_US/1000;
            this.bytes=bytes;
            this.length=length;
            this.torn=bytes!=length;
        }
    }

    static Scan scan(File file,Sink sink)throws Exception {
        long length=file.length(),bytes=0,frames=0;
        CRC32 crc=new CRC32();
        byte[] frame=new byte[MAX_FRAME];
        try(DataInputStream in=new DataInputStream(new BufferedInputStream(new FileInputStream(file),65536))){
            while(length-bytes>=HEADER){
                int magic=in.readInt(),size=in.readInt(),check=in.readInt();
                if(magic!=MAGIC||size<=0||size>MAX_FRAME)
                    throw new IOException("录音断点格式错误，已保留原件");
                if(length-bytes-HEADER<size)break; // Last write torn, never a middle fault.
                in.readFully(frame,0,size);
                crc.reset();crc.update(frame,0,size);
                if((int)crc.getValue()!=check)throw new IOException("录音断点校验失败，已保留原件");
                if(sink!=null)sink.frame(frame,size,frames*FRAME_US);
                bytes+=HEADER+size;
                frames++;
            }
        }
        return new Scan(frames,bytes,length);
    }

    static void repairTail(File file,Scan scan)throws IOException {
        if(!scan.torn)return;
        try(RandomAccessFile append=new RandomAccessFile(file,"rw")){
            if(scan.frames==0||scan.length!=append.length())throw new IOException("录音断点已变化");
            append.setLength(scan.bytes);
            append.getFD().sync();
        }
    }
}
