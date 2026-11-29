package com.shopsuite.shop;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.telephony.SmsMessage;

public class SmsResultReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context context,Intent intent){
    try {
      boolean delivery="com.shopsuite.shop.SMS_DELIVERED".equals(intent.getAction());
      int result=getResultCode();
      if(delivery){byte[] pdu=intent.getByteArrayExtra("pdu");if(pdu==null)return;SmsMessage report=SmsMessage.createFromPdu(pdu,intent.getStringExtra("format"));if(report==null)return;result=report.getStatus();if(result>=32)return;}
      SmsJournal.result(context,intent.getStringExtra("id"),intent.getIntExtra("part",0),delivery,result);
      SmsGatewayService.resultsChanged();
    }catch(Exception ignored){}
  }
}
