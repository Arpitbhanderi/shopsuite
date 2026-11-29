package com.shopsuite.shop;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.telephony.SmsManager;
import android.telephony.SubscriptionManager;
import android.webkit.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.*;
import java.net.*;
import java.io.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;

public class SmsGatewayService extends Service {
  private static final String PROJECT="your-firebase-project";
  private static final String ROOT="projects/"+PROJECT+"/databases/(default)/documents";
  private static final String API="https://firestore.googleapis.com/v1/";
  private ScheduledExecutorService worker;
  private JSONObject session;
  private long expires=0,lastHeartbeat=0;
  private String gatewayVersion;
  private volatile boolean stopped=false;
  public static volatile boolean running=false;
  private static volatile SmsGatewayService active;
  private SharedPreferences prefs;
  private String device,generation;
  private WebView liveView;
  private final Handler main=new Handler(Looper.getMainLooper());
  private final AtomicBoolean wakeQueued=new AtomicBoolean(false);
  private long liveReloadAt=0;

  @Override public IBinder onBind(Intent intent){return null;}
  @Override public void onCreate(){
    super.onCreate();prefs=getSharedPreferences("sms-gateway",0);
    NotificationManager notifications=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
    notifications.createNotificationChannel(new NotificationChannel("sms-gateway","Shop SMS gateway",NotificationManager.IMPORTANCE_LOW));
    PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    Notification notification=new Notification.Builder(this,"sms-gateway").setSmallIcon(android.R.drawable.stat_notify_chat).setContentTitle("ShopSuite SMS gateway").setContentText("Sending queued shop messages through this phone’s SIM").setContentIntent(open).setOngoing(true).build();
    if(Build.VERSION.SDK_INT>=34)startForeground(701,notification,android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);else startForeground(701,notification);
    running=true;active=this;
    worker=Executors.newSingleThreadScheduledExecutor();
    worker.scheduleWithFixedDelay(()->tick(),0,30,TimeUnit.SECONDS);
    startLiveQueue();
  }
  @Override public int onStartCommand(Intent intent,int flags,int startId){if(!prefs.getBoolean("enabled",false))stopSelf();return START_STICKY;}
  @Override public void onDestroy(){stopped=true;running=false;if(active==this)active=null;if(worker!=null)worker.shutdownNow();main.removeCallbacksAndMessages(null);if(liveView!=null){liveView.removeJavascriptInterface("ShopSuiteSmsLive");liveView.destroy();liveView=null;}super.onDestroy();}
  private void startLiveQueue(){
    liveView=new WebView(this);WebSettings settings=liveView.getSettings();
    settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
    liveView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT,false);
    liveView.addJavascriptInterface(new Object(){
      @JavascriptInterface public void changed(String kind){
        if(stopped)return;
        if("queue".equals(kind)||"config".equals(kind)){
          prefs.edit().putBoolean("live_connected",true).apply();
          android.util.Log.i("ShopSuiteSmsGateway","Live "+kind+" update");wakeForQueue();
        }else if("connected".equals(kind)){prefs.edit().putBoolean("live_connected",true).apply();}
        else{prefs.edit().putBoolean("live_connected",false).apply();main.postDelayed(()->reloadLiveQueue(),15000);}
      }
    },"ShopSuiteSmsLive");
    liveView.setWebViewClient(new WebViewClient(){
      @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){return !request.getUrl().toString().equals("https://your-firebase-project.web.app/sms-gateway.html");}
      @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){if(request.isForMainFrame()){prefs.edit().putBoolean("live_connected",false).apply();main.postDelayed(()->reloadLiveQueue(),15000);}}
      @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail){view.destroy();liveView=null;prefs.edit().putBoolean("live_connected",false).apply();main.postDelayed(()->{if(!stopped)startLiveQueue();},5000);return true;}
    });
    prefs.edit().putBoolean("live_connected",false).apply();
    liveView.loadUrl("https://your-firebase-project.web.app/sms-gateway.html");
  }
  private void reloadLiveQueue(){if(!stopped&&liveView!=null&&System.currentTimeMillis()-liveReloadAt>10000){liveReloadAt=System.currentTimeMillis();liveView.reload();}}
  private void wakeForQueue(){
    if(stopped||worker==null||!wakeQueued.compareAndSet(false,true))return;
    try{worker.execute(()->{wakeQueued.set(false);tick();});}catch(RejectedExecutionException ignored){wakeQueued.set(false);}
  }
  static void resultsChanged(){
    SmsGatewayService service=active;
    if(service==null||service.stopped||service.worker==null)return;
    try{service.worker.execute(()->{try{if(service.session!=null&&!service.stopped){service.token();service.flushResults();}}catch(Exception error){android.util.Log.w("ShopSuiteSmsGateway","Sending result saved locally; cloud update will retry");}});}catch(RejectedExecutionException ignored){}
  }
  private void halt(String error){prefs.edit().putBoolean("enabled",false).putString("error",error).apply();stopped=true;stopSelf();}
  private void tick(){
    if(stopped||!prefs.getBoolean("enabled",false))return;
    PowerManager.WakeLock wake=((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"ShopSuite:SmsQueue");wake.acquire(25000);
    try {
      if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED){halt("SMS permission is missing. Reconnect this phone and allow SMS access.");return;}
      if(session==null){session=new JSONObject(SmsSecrets.load(this));device=session.getString("device_id");generation=session.getString("generation");}
      token();
      JSONObject gateway=get("_sms_gateway/config");JSONObject fields=gateway.getJSONObject("fields");gatewayVersion=gateway.getString("updateTime");
      if(!bool(fields,"enabled")||!device.equals(string(fields,"device_id"))||!generation.equals(string(fields,"generation"))){halt("Gateway disabled or moved to another phone. Reconnect here to use this phone again.");return;}
      flushResults();
      int sim=SubscriptionManager.getDefaultSmsSubscriptionId();
      if(sim<0){heartbeat("Select a default SMS SIM in Android settings");return;}
      String day=LocalDate.now(ZoneId.of("Asia/Kolkata")).toString();
      int used=day.equals(prefs.getString("day",""))?prefs.getInt("count",0):0;
      if(used>=50){heartbeat("Daily limit reached (50 messages). Resumes tomorrow.");return;}
      heartbeat("Ready · "+used+"/50 messages today");
      JSONObject query=new JSONObject().put("structuredQuery",new JSONObject().put("from",new JSONArray().put(new JSONObject().put("collectionId","_sms_messages"))).put("where",new JSONObject().put("fieldFilter",new JSONObject().put("field",new JSONObject().put("fieldPath","status")).put("op","EQUAL").put("value",new JSONObject().put("stringValue","queued")))).put("limit",1));
      JSONArray results=(JSONArray)request(API+ROOT+":runQuery","POST",query.toString(),true);
      for(int i=0;i<results.length();i++)if(results.getJSONObject(i).has("document")){send(results.getJSONObject(i).getJSONObject("document"),sim,day,used);break;}
      prefs.edit().putString("error","").apply();
    } catch(ApiError error){
      android.util.Log.w("ShopSuiteSmsGateway","Gateway HTTP "+error.code);
      prefs.edit().putString("error",error.code==403?"Gateway access was denied. Sign in as owner and reconnect.":"Gateway connection unavailable. Messages stay queued.").apply();
      if(error.code==401||error.code==403){halt("Session access expired or was revoked. Sign in as owner and reconnect this phone.");}
    } catch(Exception error){android.util.Log.w("ShopSuiteSmsGateway","Gateway check failed: "+error.getClass().getSimpleName());prefs.edit().putString("error","Gateway could not connect. Check internet and reconnect if this continues.").apply();}
    finally{if(wake.isHeld())wake.release();}
  }
  private void heartbeat(String health)throws Exception {
    prefs.edit().putString("health",health).apply();
    if(System.currentTimeMillis()-lastHeartbeat<120000)return;
    patch("_sms_gateway/config",new JSONObject().put("health",health),gatewayVersion,true);lastHeartbeat=System.currentTimeMillis();
  }
  private void send(JSONObject document,int sim,String day,int used)throws Exception {
    String name=document.getString("name"),id=name.substring(name.lastIndexOf('/')+1);
    JSONObject fields=document.getJSONObject("fields");String phone=string(fields,"phone"),text=string(fields,"text");
    boolean expired=Instant.parse(fields.getJSONObject("expires_at").getString("timestampValue")).toEpochMilli()<=System.currentTimeMillis();
    boolean invalid=!phone.matches("\\+[1-9][0-9]{7,14}")||text.isEmpty()||text.length()>480;
    JSONObject claim=new JSONObject().put("status",expired||invalid?"failed":"sending").put("device_id",device).put("generation",generation).put("error",expired?"Message expired before the phone could send it":invalid?"Invalid message or recipient":"");
    try{patch("_sms_messages/"+id,claim,document.getString("updateTime"),false);}catch(ApiError conflict){if(conflict.code==400||conflict.code==409||conflict.code==412)return;throw conflict;}
    if(expired||invalid)return;
    if(SmsJournal.contains(this,id)){patch("_sms_messages/"+id,new JSONObject().put("status","unknown").put("error","This phone already recorded an attempt; check the phone before resending"),null,false);return;}
    if(stopped||!prefs.getBoolean("enabled",false)||!generation.equals(prefs.getString("generation","")))return;
    SmsManager sms=SmsManager.getSmsManagerForSubscriptionId(sim);ArrayList<String> parts=sms.divideMessage(text);
    SmsJournal.begin(this,id,parts.size());
    if(!prefs.edit().putString("day",day).putInt("count",used+1).commit()){SmsJournal.fail(this,id,"Could not save daily counter. Check phone before resending.");return;}
    ArrayList<PendingIntent> sent=new ArrayList<>(),delivered=new ArrayList<>();
    for(int i=0;i<parts.size();i++){
      sent.add(resultIntent(id,i,false));delivered.add(resultIntent(id,i,true));
    }
    try {sms.sendMultipartTextMessage(phone,null,parts,sent,delivered);}
    catch(Exception error){SmsJournal.fail(this,id,"Android could not submit the SMS. Check SIM, signal and permissions before resending.");}
  }
  private PendingIntent resultIntent(String id,int part,boolean delivery){
    Intent intent=new Intent(this,SmsResultReceiver.class).setAction("com.shopsuite.shop.SMS_"+(delivery?"DELIVERED":"SENT")).setData(Uri.parse("shopsuitesms://"+id+"/"+part+"/"+delivery)).putExtra("id",id).putExtra("part",part);
    // Android must fill carrier result extras (including the delivery PDU).
    return PendingIntent.getBroadcast(this,0,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_MUTABLE);
  }
  private void flushResults()throws Exception {
    JSONObject all=SmsJournal.all(this);
    for(Iterator<String> keys=all.keys();keys.hasNext();){
      String id=keys.next();JSONObject entry=all.getJSONObject(id);
      if("sending".equals(entry.optString("status"))&&System.currentTimeMillis()-entry.getLong("at")>600000){SmsJournal.fail(this,id,"Sending result was not received. Check the phone before creating another SMS.");entry=SmsJournal.all(this).getJSONObject(id);}
      if(!entry.optBoolean("dirty"))continue;
      if(!SmsOutcome.canSync(entry.optString("status")))continue;
      JSONObject remote;
      try{remote=get("_sms_messages/"+id);}catch(ApiError error){if(error.code==404){markSynced(id,entry);continue;}throw error;}
      String status=string(remote.getJSONObject("fields"),"status");
      if(!Arrays.asList("sending","unknown","sent").contains(status)){markSynced(id,entry);continue;}
      patch("_sms_messages/"+id,new JSONObject().put("status",entry.getString("status")).put("error",entry.optString("error")),remote.getString("updateTime"),false);
      markSynced(id,entry);
    }
  }
  private void markSynced(String id,JSONObject entry)throws Exception {
    synchronized(SmsJournal.class){JSONObject latest=SmsJournal.all(this).getJSONObject(id);if(latest.toString().equals(entry.toString())){latest.put("dirty",false);SmsJournal.put(this,id,latest);}}
  }
  private String token()throws Exception {
    if(System.currentTimeMillis()<expires)return session.getString("id_token");
    String body="grant_type=refresh_token&refresh_token="+URLEncoder.encode(session.getString("refresh_token"),"UTF-8");
    JSONObject result;
    try{result=(JSONObject)request("https://securetoken.googleapis.com/v1/token?key="+URLEncoder.encode(session.getString("api_key"),"UTF-8"),"POST",body,false);}
    catch(ApiError error){if(error.code==400)throw new ApiError(401);throw error;}
    JSONObject claims=new JSONObject(new String(android.util.Base64.decode(result.getString("id_token").split("\\.")[1],android.util.Base64.URL_SAFE),"UTF-8"));
    if(!session.getString("uid").equals(result.getString("user_id"))||!PROJECT.equals(claims.getString("aud"))||!("https://securetoken.google.com/"+PROJECT).equals(claims.getString("iss")))throw new Exception("Session project mismatch");
    if(stopped||!generation.equals(prefs.getString("generation","")))throw new Exception("Gateway session replaced");
    session.put("id_token",result.getString("id_token")).put("refresh_token",result.getString("refresh_token"));SmsSecrets.save(this,session.toString());expires=System.currentTimeMillis()+3300000;return session.getString("id_token");
  }
  private JSONObject get(String path)throws Exception {return (JSONObject)request(API+ROOT+"/"+path,"GET",null,true);}
  private void patch(String path,JSONObject values,String version,boolean heartbeat)throws Exception {
    JSONObject fields=new JSONObject();JSONArray mask=new JSONArray();for(Iterator<String> keys=values.keys();keys.hasNext();){String key=keys.next();Object value=values.get(key);fields.put(key,new JSONObject().put(value instanceof Boolean?"booleanValue":"stringValue",value));mask.put(key);}
    JSONArray transforms=new JSONArray().put(new JSONObject().put("fieldPath","updated_at").put("setToServerValue","REQUEST_TIME"));
    if(heartbeat)transforms.put(new JSONObject().put("fieldPath","last_seen").put("setToServerValue","REQUEST_TIME"));
    JSONObject write=new JSONObject().put("update",new JSONObject().put("name",ROOT+"/"+path).put("fields",fields)).put("updateMask",new JSONObject().put("fieldPaths",mask)).put("updateTransforms",transforms);
    if(version!=null)write.put("currentDocument",new JSONObject().put("updateTime",version));else write.put("currentDocument",new JSONObject().put("exists",true));
    request(API+ROOT+":commit","POST",new JSONObject().put("writes",new JSONArray().put(write)).toString(),true);
  }
  private Object request(String url,String method,String body,boolean authenticated)throws Exception {
    HttpURLConnection connection=(HttpURLConnection)new URL(url).openConnection();
    try{
      connection.setRequestMethod(method);connection.setConnectTimeout(10000);connection.setReadTimeout(10000);
      if(authenticated)connection.setRequestProperty("Authorization","Bearer "+session.getString("id_token"));
      if(body!=null){connection.setDoOutput(true);connection.setRequestProperty("Content-Type",authenticated?"application/json":"application/x-www-form-urlencoded");try(OutputStream output=connection.getOutputStream()){output.write(body.getBytes("UTF-8"));}}
      int code=connection.getResponseCode();if(code<200||code>=300){if(code==401)expires=0;throw new ApiError(code);}
      ByteArrayOutputStream data=new ByteArrayOutputStream();try(InputStream input=connection.getInputStream()){byte[] buffer=new byte[4096];int read;while((read=input.read(buffer))!=-1)data.write(buffer,0,read);}
      return new JSONTokener(data.toString("UTF-8")).nextValue();
    }finally{connection.disconnect();}
  }
  private static String string(JSONObject fields,String name){JSONObject value=fields.optJSONObject(name);return value==null?"":value.optString("stringValue","");}
  private static boolean bool(JSONObject fields,String name){JSONObject value=fields.optJSONObject(name);return value!=null&&value.optBoolean("booleanValue");}
  private static class ApiError extends Exception {final int code;ApiError(int code){super("Gateway HTTP "+code);this.code=code;}}
}
