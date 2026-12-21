package com.shopsuite.shop;

import android.app.Activity;
import android.Manifest;
import android.content.pm.PackageManager;
import android.webkit.PermissionRequest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Vibrator;
import android.os.VibrationEffect;
import android.os.Handler;
import android.os.Looper;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.provider.Settings;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.print.PrintDocumentAdapter;
import android.print.PageRange;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.FrameLayout;
import android.view.ViewGroup;
import android.widget.TextView;
import android.widget.Toast;
import android.util.Base64;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Locale;

public class MainActivity extends Activity {
  private WebView web;
  private WebView printView;
  private FrameLayout shopContainer;
  private SharedPreferences prefs;
  private String origin="", fingerprint="";
  private ValueCallback<Uri[]> fileCallback;
  private PermissionRequest cameraRequest;
  private TextToSpeech speech;
  private boolean speechReady;
  private String pendingSpeech;
  private final java.util.ArrayList<Runnable> speechTasks=new java.util.ArrayList<>();
  private static final int CAMERA_PERMISSION=22;
  private static final int SMS_PERMISSION=23;
  private String pendingSmsSession;
  private byte[] exportBytes;
  private static final int PICK_FILE=20, SAVE_FILE=21;

  @Override public void onCreate(Bundle state){
    super.onCreate(state);
    enterFullScreen();
    // Zankar Vision magenta, the same as the app's header, so the status bar reads as part of it.
    getWindow().setStatusBarColor(0xffc21250);
    getWindow().setNavigationBarColor(0xffffffff);
    getWindow().getDecorView().setBackgroundColor(0xffc21250);
    // Keep the interface clear of system bars on Android 15+, but only of bars that are showing:
    // the app runs full screen, and padding for a hidden status bar left an empty band above the header.
    // The keyboard (ime) is included so adjustResize still lifts fields above it.
    getWindow().getDecorView().setOnApplyWindowInsetsListener((view,insets)->{
      if(android.os.Build.VERSION.SDK_INT>=30){
        android.graphics.Insets bars=insets.getInsets(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout()|android.view.WindowInsets.Type.ime());
        view.setPadding(bars.left,bars.top,bars.right,bars.bottom);
        return android.view.WindowInsets.CONSUMED;
      }
      view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
      return insets.consumeSystemWindowInsets();
    });
    prefs=getSharedPreferences("shop-pair",MODE_PRIVATE);
    origin=prefs.getString("origin","");fingerprint=prefs.getString("fingerprint","");
    // Migrate the old PC pairing once. Later explicit pairing choices remain saved.
    if(!"your-firebase-project".equals(prefs.getString("firebase-project",""))){
      origin="https://your-firebase-project.web.app";fingerprint="";
      prefs.edit().putString("origin",origin).putString("fingerprint",fingerprint).putString("firebase-project","your-firebase-project").apply();
    }
    CookieManager.getInstance().setAcceptCookie(true);
    if(!handlePairIntent(getIntent())){if(origin.isEmpty())showPairing();else openShop();}
  }
  // The status bar stays visible, in the header's magenta with white icons: a hidden bar still left
  // its height (or a camera cutout's) as an empty light band above the header on many phones.
  private void enterFullScreen(){
    getWindow().getDecorView().setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
  }
  @Override public void onWindowFocusChanged(boolean focused){super.onWindowFocusChanged(focused);if(focused)enterFullScreen();}
  @Override protected void onResume(){
    super.onResume();
    SharedPreferences smsState=getSharedPreferences("sms-gateway",0);
    // One upgrade recovery for the old partial-result 403. The service still
    // validates the owner session and current gateway before sending anything.
    if(!smsState.getBoolean("multipart_recovery_v1",false)){
      boolean recover=!smsState.getBoolean("enabled",false)&&"Session access expired or was revoked. Sign in as owner and reconnect this phone.".equals(smsState.getString("error",""))&&getSharedPreferences("sms-secrets",0).contains("session");
      SharedPreferences.Editor recovery=smsState.edit().putBoolean("multipart_recovery_v1",true);
      if(recover)recovery.putBoolean("enabled",true).putString("error","");
      recovery.commit();
    }
    if(getSharedPreferences("sms-gateway",0).getBoolean("enabled",false)&&!SmsGatewayService.running&&checkSelfPermission(Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED){
      try{startForegroundService(new Intent(this,SmsGatewayService.class));}catch(Exception error){getSharedPreferences("sms-gateway",0).edit().putString("error","Open SMS messages and reconnect to resume the gateway.").apply();}
    }
  }
  @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);handlePairIntent(intent);}
  private boolean handlePairIntent(Intent intent){
    Uri uri=intent.getData();if(uri==null||!"shopsuite".equals(uri.getScheme())||!"pair".equals(uri.getHost()))return false;
    confirmPair(uri.getQueryParameter("code"));return true;
  }
  private void showPairing(){
    LinearLayout layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);layout.setPadding(32,56,32,32);layout.setBackgroundColor(0xffffffff);
    TextView title=new TextView(this);title.setText("Connect to ShopSuite");title.setTextSize(26);layout.addView(title);
    TextView instructions=new TextView(this);instructions.setText("Connect to the shop Wi-Fi. On the computer, open Shop & bill settings → Connect Android phones. Scan its QR using your phone camera, or paste the pairing code here. The shop computer must stay open.");instructions.setPadding(0,24,0,24);instructions.setTextSize(16);layout.addView(instructions);
    EditText code=new EditText(this);code.setHint("Paste HTTPS website address or pairing code");code.setMinLines(3);layout.addView(code);
    Button connect=new Button(this);connect.setText("Connect to shop");connect.setOnClickListener(view->confirmPair(code.getText().toString()));layout.addView(connect);
    if(!origin.isEmpty()){Button back=new Button(this);back.setText("Return to current shop");back.setOnClickListener(v->openShop());layout.addView(back);}
    setContentView(layout);
  }
  private void confirmPair(String code){
    try{
      if(code==null)throw new Exception();
      if(code.startsWith("shopsuite://"))code=Uri.parse(code).getQueryParameter("code");
      code=code.trim();
      JSONObject data=code.startsWith("https://")?new JSONObject().put("url",code).put("mode","hosted"):new JSONObject(new String(Base64.decode(code,Base64.URL_SAFE|Base64.NO_WRAP),"UTF-8"));
      String address=data.getString("url"), pin=data.optString("fingerprint", "").toLowerCase(Locale.ROOT);
      Uri parsed=Uri.parse(address);
      if(!"https".equals(parsed.getScheme())||parsed.getHost()==null||parsed.getUserInfo()!=null||parsed.getQuery()!=null||parsed.getFragment()!=null||!(pin.matches("[a-f0-9]{64}")||(pin.isEmpty()&&"hosted".equals(data.optString("mode"))))||(!parsed.getPath().isEmpty()&&!parsed.getPath().equals("/")))throw new Exception();
      new AlertDialog.Builder(this).setTitle("Connect to this shop?").setMessage(address+"\n\nVerify this is your shop website or pairing code. Staff still need their own login.").setNegativeButton("Cancel",(d,w)->{if(origin.isEmpty())showPairing();}).setPositiveButton("Pair",(d,w)->{
        origin=address.endsWith("/")?address.substring(0,address.length()-1):address;fingerprint=pin;
        prefs.edit().putString("origin",origin).putString("fingerprint",fingerprint).apply();
        CookieManager.getInstance().removeAllCookies(done->openShop());
      }).show();
    }catch(Exception error){Toast.makeText(this,"Invalid website address or pairing code.",Toast.LENGTH_LONG).show();if(origin.isEmpty())showPairing();}
  }
  private boolean trustedUrl(String url){
    try{
      Uri expected=Uri.parse(origin), actual=Uri.parse(url);
      int expectedPort=expected.getPort()==-1?443:expected.getPort(), actualPort=actual.getPort()==-1?443:actual.getPort();
      return "https".equals(actual.getScheme())&&actual.getUserInfo()==null&&expected.getHost()!=null&&expected.getHost().equalsIgnoreCase(actual.getHost())&&expectedPort==actualPort;
    }catch(Exception e){return false;}
  }
  private void showCameraSettings(){
    new AlertDialog.Builder(this).setTitle("Allow camera access")
      .setMessage("Open Permissions > Camera and choose Allow only while using the app. Then return and tap Retry camera in the scanner.")
      .setNegativeButton("Cancel",null).setPositiveButton("Open settings",(d,w)->startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())))).show();
  }
  private void checkCertificate(SslErrorHandler handler,SslError error){
    try{
      Bundle bundle=SslCertificate.saveState(error.getCertificate());byte[] bytes=bundle.getByteArray("x509-certificate");
      X509Certificate certificate=(X509Certificate)CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(bytes));certificate.checkValidity();
      byte[] digest=MessageDigest.getInstance("SHA-256").digest(bytes);StringBuilder hex=new StringBuilder();for(byte b:digest)hex.append(String.format(Locale.ROOT,"%02x",b));
      if(!fingerprint.isEmpty()&&trustedUrl(error.getUrl())&&hex.toString().equals(fingerprint)){handler.proceed();return;}
    }catch(Exception ignored){}
    handler.cancel();Toast.makeText(this,"The shop certificate does not match. Re-pair from the computer settings.",Toast.LENGTH_LONG).show();
  }
  private void openShop(){
    if(cameraRequest!=null){cameraRequest.deny();cameraRequest=null;}
    if(web!=null)web.destroy();web=new WebView(this);
    WebSettings settings=web.getSettings();settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);settings.setSupportMultipleWindows(false);
    CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
    web.addJavascriptInterface(new NativeActions(),"ShopSuiteAndroid");
    web.setWebViewClient(new WebViewClient(){
      @Override public void onReceivedSslError(WebView view,SslErrorHandler handler,SslError error){checkCertificate(handler,error);}
      @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
        String url=request.getUrl().toString();if(trustedUrl(url))return false;
        String scheme=request.getUrl().getScheme();if("https".equals(scheme)||"tel".equals(scheme)||"mailto".equals(scheme)){try{startActivity(new Intent(Intent.ACTION_VIEW,request.getUrl()));}catch(Exception ignored){}}return true;
      }
      @Override public void onPageFinished(WebView view,String url){
        CookieManager.getInstance().flush();
        if(trustedUrl(url)&&!prefs.getBoolean("camera-introduction",false)&&checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){
          prefs.edit().putBoolean("camera-introduction",true).apply();
          new AlertDialog.Builder(MainActivity.this).setTitle("Enable barcode scanner")
            .setMessage("ShopSuite needs camera access to scan product barcodes. You can also enter barcodes manually.")
            .setNegativeButton("Later",null).setPositiveButton("Allow camera",(d,w)->requestPermissions(new String[]{Manifest.permission.CAMERA},CAMERA_PERMISSION)).show();
        }
      }
      @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){if(request.isForMainFrame())showConnectionError();}
    });
    web.setWebChromeClient(new WebChromeClient(){
      @Override public void onPermissionRequest(PermissionRequest request){
        runOnUiThread(()->{
          if(!trustedUrl(request.getOrigin().toString())||web==null||!trustedUrl(web.getUrl())){request.deny();return;}
          // Camera serves the barcode scanner; microphone serves the Counter Bot.
          java.util.ArrayList<String> missing=new java.util.ArrayList<>();
          for(String resource:request.getResources()){String permission=mediaPermission(resource);if(permission!=null&&checkSelfPermission(permission)!=PackageManager.PERMISSION_GRANTED&&!missing.contains(permission))missing.add(permission);}
          if(missing.isEmpty()){grantMedia(request);return;}
          if(cameraRequest!=null)cameraRequest.deny();cameraRequest=request;requestPermissions(missing.toArray(new String[0]),CAMERA_PERMISSION);
        });
      }
      @Override public void onPermissionRequestCanceled(PermissionRequest request){if(cameraRequest==request)cameraRequest=null;}
      @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams parameters){
        if(fileCallback!=null)fileCallback.onReceiveValue(null);fileCallback=callback;
        Intent picker=new Intent(Intent.ACTION_OPEN_DOCUMENT);picker.addCategory(Intent.CATEGORY_OPENABLE);picker.setType("image/*");
        startActivityForResult(picker,PICK_FILE);return true;
      }
    });
    web.setOnLongClickListener(v->{return false;});
    shopContainer=new FrameLayout(this);shopContainer.addView(web,new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT));
    setContentView(shopContainer);web.clearCache(true);web.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);web.loadUrl(origin);
  }
  private void showConnectionError(){
    runOnUiThread(()->{
      LinearLayout layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);layout.setPadding(32,64,32,32);layout.setBackgroundColor(0xffffffff);
      TextView text=new TextView(this);text.setText(fingerprint.isEmpty()?"ShopSuite unavailable\n\nCheck your internet connection and try again. Your saved login is retained.":"Shop computer unavailable\n\nKeep ShopSuite open on the computer and connect this phone to the same Wi-Fi. Your saved login is retained.");text.setTextSize(18);layout.addView(text);
      Button retry=new Button(this);retry.setText("Reconnect");retry.setOnClickListener(v->openShop());layout.addView(retry);
      Button pair=new Button(this);pair.setText("Change pairing");pair.setOnClickListener(v->showPairing());layout.addView(pair);setContentView(layout);
    });
  }
  @Override public void onRequestPermissionsResult(int requestCode,String[] permissions,int[] results){
    super.onRequestPermissionsResult(requestCode,permissions,results);
    if(requestCode==SMS_PERMISSION){
      if(checkSelfPermission(Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED)startSmsGateway();
      else{getSharedPreferences("sms-gateway",0).edit().putString("error","SMS permission was not granted. Allow SMS access in Android app settings, then reconnect.").apply();pendingSmsSession=null;Toast.makeText(this,"SMS gateway needs SMS permission",Toast.LENGTH_LONG).show();}
    }
    if(requestCode==CAMERA_PERMISSION){
      boolean cameraDenied=false,microphoneDenied=false;
      for(int i=0;i<permissions.length&&i<results.length;i++)if(results[i]!=PackageManager.PERMISSION_GRANTED){
        if(Manifest.permission.CAMERA.equals(permissions[i]))cameraDenied=true;
        if(Manifest.permission.RECORD_AUDIO.equals(permissions[i]))microphoneDenied=true;
      }
      if(cameraRequest!=null){
        PermissionRequest request=cameraRequest;cameraRequest=null;
        if(web!=null&&trustedUrl(web.getUrl())&&trustedUrl(request.getOrigin().toString()))grantMedia(request);else request.deny();
      }
      if(cameraDenied)showCameraSettings();
      if(microphoneDenied)Toast.makeText(this,"Counter Bot needs the microphone. Allow it in Android app settings > Permissions.",Toast.LENGTH_LONG).show();
    }
  }
  private static String mediaPermission(String resource){
    if(PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource))return Manifest.permission.CAMERA;
    if(PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource))return Manifest.permission.RECORD_AUDIO;
    return null;
  }
  // Grant only the camera/microphone resources whose Android permission is held.
  private void grantMedia(PermissionRequest request){
    java.util.ArrayList<String> allowed=new java.util.ArrayList<>();
    for(String resource:request.getResources()){String permission=mediaPermission(resource);if(permission!=null&&checkSelfPermission(permission)==PackageManager.PERMISSION_GRANTED)allowed.add(resource);}
    if(allowed.isEmpty())request.deny();else request.grant(allowed.toArray(new String[0]));
  }
  // Counter Bot voice. Android WebView has no speech synthesis, so replies use the phone's engine.
  private void speakNow(String text,String language,String id,String voiceName,float rate){
    if(speech==null||!speechReady)return;
    Locale locale=Locale.forLanguageTag(language==null||language.isEmpty()?"en-IN":language);
    if(speech.isLanguageAvailable(locale)<TextToSpeech.LANG_AVAILABLE)locale=speech.isLanguageAvailable(new Locale("hi","IN"))>=TextToSpeech.LANG_AVAILABLE?new Locale("hi","IN"):Locale.getDefault();
    // setLanguage resets to the engine's default voice; a chosen voice is applied after it.
    speech.setLanguage(locale);
    if(voiceName!=null&&!voiceName.isEmpty()){
      try{java.util.Set<Voice> voices=speech.getVoices();if(voices!=null)for(Voice voice:voices)if(voiceName.equals(voice.getName())){speech.setVoice(voice);break;}}catch(Exception ignored){}
    }
    speech.setSpeechRate(Math.max(0.6f,Math.min(1.6f,rate)));
    if(speech.speak(text,TextToSpeech.QUEUE_FLUSH,null,id)!=TextToSpeech.SUCCESS)speechFinished(id);
  }
  // Start the phone's speech engine once; run the task when it is ready.
  private void withSpeech(Runnable task,Runnable failed){
    if(speech!=null&&speechReady){task.run();return;}
    speechTasks.add(task);
    if(speech!=null)return;
    speech=new TextToSpeech(this,status->{
      if(status!=TextToSpeech.SUCCESS){speech=null;speechTasks.clear();failed.run();return;}
      speechReady=true;
      speech.setOnUtteranceProgressListener(new UtteranceProgressListener(){
        @Override public void onStart(String utterance){}
        @Override public void onDone(String utterance){speechFinished(utterance);}
        @Override public void onError(String utterance){speechFinished(utterance);}
        @Override public void onStop(String utterance,boolean interrupted){speechFinished(utterance);}
      });
      java.util.ArrayList<Runnable> tasks=new java.util.ArrayList<>(speechTasks);speechTasks.clear();
      for(Runnable next:tasks)next.run();
    });
  }
  private void sendVoices(){
    org.json.JSONArray list=new org.json.JSONArray();
    try{
      java.util.Set<Voice> voices=speech==null?null:speech.getVoices();
      if(voices!=null)for(Voice voice:voices){
        Locale locale=voice.getLocale();String language=locale.getLanguage();
        // Hindi and Gujarati voices, and English voices with an Indian accent.
        if(!("hi".equals(language)||"gu".equals(language)||"en".equals(language)&&"IN".equals(locale.getCountry())))continue;
        java.util.Set<String> features=voice.getFeatures();
        list.put(new JSONObject().put("name",voice.getName()).put("lang",language).put("quality",voice.getQuality()).put("online",voice.isNetworkConnectionRequired()).put("installed",features==null||!features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)));
      }
    }catch(Exception ignored){}
    if(web!=null&&trustedUrl(web.getUrl()))web.evaluateJavascript("window.dispatchEvent(new CustomEvent('shopsuite-tts-voices',{detail:"+list.toString()+"}))",null);
  }
  // The id lets the page ignore the "finished" signal of an utterance it already interrupted.
  private void speechFinished(String id){
    runOnUiThread(()->{if(web!=null&&trustedUrl(web.getUrl()))web.evaluateJavascript("window.dispatchEvent(new CustomEvent('shopsuite-tts-done',{detail:"+JSONObject.quote(id)+"}))",null);});
  }
  public class NativeActions{
    @JavascriptInterface public String smsGatewayState(){
      try{
        SharedPreferences state=getSharedPreferences("sms-gateway",0);String device=state.getString("device_id","");
        if(device.isEmpty()){device=java.util.UUID.randomUUID().toString();state.edit().putString("device_id",device).commit();}
        return new JSONObject().put("device_id",device).put("enabled",state.getBoolean("enabled",false)).put("running",SmsGatewayService.running).put("live_connected",state.getBoolean("live_connected",false)).put("error",state.getString("error","")).toString();
      }catch(Exception e){return "{}";}
    }
    @JavascriptInterface public void enableSmsGateway(String json){
      if(json==null||json.length()>20000)return;
      runOnUiThread(()->{
        if(!smsOrigin())return;
        new AlertDialog.Builder(MainActivity.this).setTitle("Use this phone as the shop SMS gateway?")
          .setMessage("ShopSuite will send messages queued by authorized shop staff through this phone’s default SMS SIM, including while the screen is locked. SMS charges use your mobile plan. A gateway notification stays visible. The limit is 50 messages per day.")
          .setNegativeButton("Cancel",(d,w)->{getSharedPreferences("sms-gateway",0).edit().putString("error","Phone connection cancelled. Tap Use this phone to try again.").apply();})
          .setPositiveButton("Enable gateway",(d,w)->{
            pendingSmsSession=json;
            java.util.ArrayList<String> permissions=new java.util.ArrayList<>();
            if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED)permissions.add(Manifest.permission.SEND_SMS);
            if(android.os.Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)permissions.add(Manifest.permission.POST_NOTIFICATIONS);
            if(permissions.isEmpty())startSmsGateway();else requestPermissions(permissions.toArray(new String[0]),SMS_PERMISSION);
          }).show();
      });
    }
    @JavascriptInterface public void stopSmsGateway(){runOnUiThread(()->{if(!smsOrigin())return;pendingSmsSession=null;getSharedPreferences("sms-gateway",0).edit().putBoolean("enabled",false).apply();stopService(new Intent(MainActivity.this,SmsGatewayService.class));SmsSecrets.clear(MainActivity.this);});}
    @JavascriptInterface public void openSmsBatterySettings(){runOnUiThread(()->{if(!smsOrigin())return;try{startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));}catch(Exception e){startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));}});}
    @JavascriptInterface public void scanFeedback(){
      runOnUiThread(()->{
        if(web==null||!trustedUrl(web.getUrl()))return;
        try{
          Vibrator vibrator=(Vibrator)getSystemService(VIBRATOR_SERVICE);
          if(vibrator!=null&&vibrator.hasVibrator())vibrator.vibrate(VibrationEffect.createOneShot(100,VibrationEffect.DEFAULT_AMPLITUDE));
        }catch(Exception ignored){}
        try{
          final ToneGenerator tone=new ToneGenerator(AudioManager.STREAM_MUSIC,75);
          tone.startTone(ToneGenerator.TONE_PROP_BEEP,120);
          new Handler(Looper.getMainLooper()).postDelayed(()->tone.release(),200);
        }catch(Exception ignored){}
      });
    }
    @JavascriptInterface public void speak(String text,String language,String requestId){speakWith(text,language,requestId,"",1f);}
    @JavascriptInterface public void speakWith(String text,String language,String requestId,String voiceName,float rate){
      if(text==null||text.isEmpty()||text.length()>3000||requestId==null)return;
      final String id=requestId.replaceAll("[^a-zA-Z0-9-]","");
      runOnUiThread(()->{
        if(web==null||!trustedUrl(web.getUrl()))return;
        // Only the newest reply is spoken if several arrive while the engine starts.
        pendingSpeech=id;
        withSpeech(()->{if(id.equals(pendingSpeech)){pendingSpeech=null;speakNow(text,language,id,voiceName,rate);}},()->{pendingSpeech=null;speechFinished(id);});
      });
    }
    @JavascriptInterface public void requestVoices(){runOnUiThread(()->{if(web==null||!trustedUrl(web.getUrl()))return;withSpeech(()->sendVoices(),()->sendVoices());});}
    @JavascriptInterface public void stopSpeaking(){runOnUiThread(()->{pendingSpeech=null;if(speech!=null&&speechReady)speech.stop();});}
    @JavascriptInterface public void openCameraSettings(){runOnUiThread(()->{if(web!=null&&trustedUrl(web.getUrl()))showCameraSettings();});}
    @JavascriptInterface public void printDocument(String html,String title,String paper){
      if(html==null||html.length()>5_000_000)return;
      runOnUiThread(()->{
        if(web==null||!trustedUrl(web.getUrl()))return;
        if(printView!=null){if(printView.getParent() instanceof ViewGroup)((ViewGroup)printView.getParent()).removeView(printView);printView.destroy();}printView=new WebView(MainActivity.this);
        printView.getSettings().setJavaScriptEnabled(true);printView.getSettings().setAllowFileAccess(false);printView.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // WebView must be attached to render fonts/images and supply a print adapter.
        shopContainer.addView(printView,0,new FrameLayout.LayoutParams(1,1));
        printView.setWebViewClient(new WebViewClient(){
          @Override public void onReceivedSslError(WebView v,SslErrorHandler h,SslError e){checkCertificate(h,e);}
          @Override public void onPageFinished(WebView view,String url){
            view.evaluateJavascript("(function(){var fonts=document.fonts?document.fonts.ready:Promise.resolve();var images=Promise.all(Array.from(document.images).map(function(i){return i.decode?i.decode().catch(function(){}):Promise.resolve();}));Promise.race([Promise.all([fonts,images]),new Promise(function(resolve){setTimeout(resolve,5000);})]).then(function(){window.nativePrintReady=true;});})()",null);
            waitForPrint(view,title,paper,0);
          }
        });printView.loadDataWithBaseURL(origin,html,"text/html","UTF-8",null);
      });
    }
    @JavascriptInterface public void saveFile(String base64,String name,String mime){
      if(base64==null||base64.length()>15_000_000)return;
      runOnUiThread(()->{if(web==null||!trustedUrl(web.getUrl()))return;try{exportBytes=Base64.decode(base64,Base64.DEFAULT);Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT);intent.addCategory(Intent.CATEGORY_OPENABLE);intent.setType(mime);intent.putExtra(Intent.EXTRA_TITLE,name.replaceAll("[^a-zA-Z0-9._-]","_"));startActivityForResult(intent,SAVE_FILE);}catch(Exception e){Toast.makeText(MainActivity.this,"Could not export file",Toast.LENGTH_LONG).show();}});
    }
  }
  private boolean smsOrigin(){return web!=null&&trustedUrl(web.getUrl())&&"https://your-firebase-project.web.app".equals(origin);}
  private void startSmsGateway(){
    if(pendingSmsSession==null||!smsOrigin())return;
    try{
      JSONObject session=new JSONObject(pendingSmsSession);SharedPreferences state=getSharedPreferences("sms-gateway",0);
      if(!state.getString("device_id","").equals(session.getString("device_id")))throw new Exception("Phone identifier mismatch");
      stopService(new Intent(this,SmsGatewayService.class));
      state.edit().putBoolean("enabled",true).putString("generation",session.getString("generation")).putString("error","").commit();
      SmsSecrets.save(this,pendingSmsSession);pendingSmsSession=null;
      startForegroundService(new Intent(this,SmsGatewayService.class));
      Toast.makeText(this,"SMS gateway enabled. Check SMS messages for connection status.",Toast.LENGTH_LONG).show();
    }catch(Exception error){getSharedPreferences("sms-gateway",0).edit().putBoolean("enabled",false).putString("error","Could not start gateway. Reconnect from SMS messages.").apply();Toast.makeText(this,"Could not start SMS gateway",Toast.LENGTH_LONG).show();pendingSmsSession=null;}
  }
  private void waitForPrint(WebView view,String title,String paper,int attempt){
    if(view!=printView||isFinishing()||isDestroyed())return;
    if(attempt>100){Toast.makeText(this,"Print layout did not finish. Open the preview and try again.",Toast.LENGTH_LONG).show();return;}
    view.evaluateJavascript("Boolean(window.nativePrintReady)",ready->{
      if("true".equals(ready)){
        PrintAttributes.MediaSize size="A4".equals(paper)?PrintAttributes.MediaSize.ISO_A4:PrintAttributes.MediaSize.ISO_A5;
        PrintManager manager=(PrintManager)getSystemService(PRINT_SERVICE);
        try{
          if(manager==null)throw new IllegalStateException("Android printing service is unavailable");
          manager.print("ShopSuite "+title,fitPrinter(view,title,size),new PrintAttributes.Builder().setMediaSize(size).setColorMode(PrintAttributes.COLOR_MODE_COLOR).setMinMargins(new PrintAttributes.Margins(236,236,236,236)).build());
        }catch(Exception error){new AlertDialog.Builder(this).setTitle("Could not open printing").setMessage("Check that an Android print service is enabled in phone Settings > Printing, then try again.\n\n"+error.getMessage()).setPositiveButton("OK",null).show();}
      }else view.postDelayed(()->waitForPrint(view,title,paper,attempt+1),100);
    });
  }
  private PrintDocumentAdapter fitPrinter(WebView view,String title,PrintAttributes.MediaSize documentSize){
    final PrintDocumentAdapter delegate=view.createPrintDocumentAdapter("ShopSuite "+title);
    return new PrintDocumentAdapter(){
      @Override public void onStart(){delegate.onStart();}
      @Override public void onLayout(PrintAttributes oldAttributes,PrintAttributes attributes,CancellationSignal cancellation,LayoutResultCallback callback,Bundle extras){
        PrintAttributes.MediaSize media=attributes.getMediaSize();
        PrintAttributes.Margins margins=attributes.getMinMargins();
        if(media==null||margins==null){callback.onLayoutFailed("Select a paper size and printer.");return;}
        double width=media.getWidthMils()-margins.getLeftMils()-margins.getRightMils();
        double height=media.getHeightMils()-margins.getTopMils()-margins.getBottomMils();
        if(width<=0||height<=0){callback.onLayoutFailed("The printer reports no printable area.");return;}
        double scale=Math.min(1.0,Math.min(width/(documentSize.getWidthMils()-472.0),height/(documentSize.getHeightMils()-472.0)));
        // Preserve pagination and shrink the whole form inside driver-imposed margins.
        String css="@page{size:auto;margin:0}@media print{body{zoom:"+Double.toString(scale)+"}}";
        view.evaluateJavascript("(function(){var s=document.getElementById('printer-fit');if(!s){s=document.createElement('style');s.id='printer-fit';document.head.appendChild(s);}s.textContent="+JSONObject.quote(css)+";})()",ignored->{
          if(cancellation.isCanceled())callback.onLayoutCancelled();
          else delegate.onLayout(oldAttributes,attributes,cancellation,callback,extras);
        });
      }
      @Override public void onWrite(PageRange[] pages,ParcelFileDescriptor destination,CancellationSignal cancellation,WriteResultCallback callback){delegate.onWrite(pages,destination,cancellation,callback);}
      @Override public void onFinish(){delegate.onFinish();}
    };
  }
  @Override protected void onActivityResult(int request,int result,Intent data){
    super.onActivityResult(request,result,data);
    if(request==PICK_FILE&&fileCallback!=null){fileCallback.onReceiveValue(result==RESULT_OK&&data!=null?new Uri[]{data.getData()}:null);fileCallback=null;}
    if(request==SAVE_FILE&&result==RESULT_OK&&data!=null&&exportBytes!=null){try(OutputStream stream=getContentResolver().openOutputStream(data.getData())){stream.write(exportBytes);Toast.makeText(this,"File saved",Toast.LENGTH_SHORT).show();}catch(Exception e){Toast.makeText(this,"Could not save file",Toast.LENGTH_LONG).show();}finally{exportBytes=null;}}
  }
  @Override protected void onPause(){super.onPause();CookieManager.getInstance().flush();}
  @Override public void onBackPressed(){if(web!=null&&web.canGoBack())web.goBack();else super.onBackPressed();}
  @Override protected void onDestroy(){if(speech!=null){speech.stop();speech.shutdown();speech=null;speechReady=false;}if(cameraRequest!=null){cameraRequest.deny();cameraRequest=null;}if(web!=null)web.destroy();if(printView!=null)printView.destroy();super.onDestroy();}
}
