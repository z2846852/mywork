package com.z2846852.bodytrace;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

public final class PhoneUsageJob extends JobService {
    private static final int ID=68522601;
    private static final long HOUR=3600000L;
    private volatile JobParameters active;

    // Optional reporting must never prevent the core app from opening.
    static boolean schedule(Context context){
        try {
            JobScheduler scheduler=context.getSystemService(JobScheduler.class);
            if(scheduler==null)return false;
            if(!new PhoneUsageDaily(context).enabled()){scheduler.cancel(ID);return true;}
            JobInfo existing=scheduler.getPendingJob(ID);
            if(existing!=null&&existing.getIntervalMillis()==6*HOUR)return true;
            int result=scheduler.schedule(new JobInfo.Builder(ID,new ComponentName(context,PhoneUsageJob.class))
                .setPeriodic(6*HOUR,HOUR).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true).build());
            if(result==JobScheduler.RESULT_SUCCESS)return true;
            android.util.Log.w("PhoneUsageJob","Android rejected phone usage scheduling");
        } catch(RuntimeException failure) {
            android.util.Log.w("PhoneUsageJob","Optional phone usage scheduling failed",failure);
        }
        return false;
    }
    @Override public boolean onStartJob(JobParameters job){
        active=job;
        new Thread(()->{
            boolean retry=false;
            try{
                PhoneUsageDaily usage=new PhoneUsageDaily(this);
                String token=new SecureStore(getApplicationContext()).read("token");
                if(token!=null&&!token.isEmpty()&&active==job)
                    usage.sync(new GitHubApi(),token,()->active==job);
            }catch(Exception e){
                retry=e instanceof java.io.IOException;
            }
            if(active==job){active=null;jobFinished(job,retry);}
        },"phone-usage-sync").start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters job){
        if(active==job)active=null;
        return true;
    }
}
