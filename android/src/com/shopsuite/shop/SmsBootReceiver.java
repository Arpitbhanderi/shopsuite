package com.shopsuite.shop;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class SmsBootReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context context,Intent intent){
    if(Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())&&context.getSharedPreferences("sms-gateway",0).getBoolean("enabled",false)){
      try{context.startForegroundService(new Intent(context,SmsGatewayService.class));}catch(Exception error){context.getSharedPreferences("sms-gateway",0).edit().putString("error","Open ShopSuite to resume the SMS gateway after restart.").apply();}
    }
  }
}
