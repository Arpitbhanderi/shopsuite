package com.shopsuite.shop;

// Pure result reducer, also exercised on the JVM without a phone or a SIM.
final class SmsOutcome {
  // Partial multipart callbacks are local progress, not a cloud result.
  // Firestore accepts only these outcomes after the initial sending claim.
  static boolean canSync(String status){return "sent".equals(status)||"delivered".equals(status)||"failed".equals(status)||"unknown".equals(status);}
  static String status(int count,int successes,int failures,int deliveries){
    if(failures==count)return "failed";
    if(failures>0)return "unknown";
    if(successes==count)return deliveries==count?"delivered":"sent";
    return "sending";
  }
}
