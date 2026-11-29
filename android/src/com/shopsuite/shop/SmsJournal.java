package com.shopsuite.shop;

import android.content.Context;
import org.json.JSONObject;

// Durable attempt marker precedes handing an SMS to Android. Never resubmit an
// attempt after a crash: carrier acceptance cannot be made atomic with Firestore.
final class SmsJournal {
  static synchronized JSONObject all(Context c) throws Exception {return new JSONObject(c.getSharedPreferences("sms-journal",0).getString("attempts","{}"));}
  static synchronized void put(Context c,String id,JSONObject value) throws Exception {
    JSONObject all=all(c);all.put(id,value);
    for(java.util.Iterator<String> keys=all.keys();keys.hasNext();){String key=keys.next();if(all.getJSONObject(key).optLong("at")<System.currentTimeMillis()-7L*86400000)keys.remove();}
    if(!c.getSharedPreferences("sms-journal",0).edit().putString("attempts",all.toString()).commit())throw new Exception("Could not save SMS attempt");
  }
  static synchronized boolean contains(Context c,String id) throws Exception {return all(c).has(id);}
  static synchronized void begin(Context c,String id,int count) throws Exception {
    if(contains(c,id))throw new Exception("SMS attempt already exists; check its result");
    JSONObject value=new JSONObject().put("at",System.currentTimeMillis()).put("parts",count).put("sent",new JSONObject()).put("delivered",new JSONObject()).put("status","sending").put("error","").put("dirty",false);
    put(c,id,value);
  }
  static synchronized void fail(Context c,String id,String error) throws Exception {JSONObject value=all(c).getJSONObject(id);value.put("status","unknown").put("error",error).put("dirty",true);put(c,id,value);}
  static synchronized void result(Context c,String id,int part,boolean delivery,int result) throws Exception {
    JSONObject value=all(c).optJSONObject(id);if(value==null)return;
    JSONObject results=value.getJSONObject(delivery?"delivered":"sent");results.put(String.valueOf(part),result);
    JSONObject sent=value.getJSONObject("sent");int ok=0,failed=0;
    for(java.util.Iterator<String> keys=sent.keys();keys.hasNext();)if(sent.getInt(keys.next())==-1)ok++;else failed++;
    int count=value.getInt("parts");
    JSONObject reports=value.getJSONObject("delivered");int delivered=0;for(java.util.Iterator<String> keys=reports.keys();keys.hasNext();)if(reports.getInt(keys.next())==0)delivered++;
    String status=SmsOutcome.status(count,ok,failed,delivered);
    // A late callback for only one part cannot erase an earlier uncertain outcome.
    if(!"sending".equals(status))value.put("status",status);
    if(failed>0)value.put("error",failed<count?"Only part of the SMS may have been sent. Check the phone before resending.":"Android SMS sending failed. Check SIM balance, signal and SMS permissions.");
    else if(ok==count)value.put("error","");
    value.put("dirty",true);put(c,id,value);
  }
}
