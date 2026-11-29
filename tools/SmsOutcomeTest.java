package com.shopsuite.shop;
public class SmsOutcomeTest {
  private static void expect(String value,int count,int sent,int failed,int delivered){String actual=SmsOutcome.status(count,sent,failed,delivered);if(!value.equals(actual))throw new AssertionError(value+" != "+actual);}
  public static void main(String[] args){
    expect("sending",1,0,0,0);expect("sent",1,1,0,0);expect("delivered",1,1,0,1);expect("failed",1,0,1,0);
    expect("sending",3,2,0,0);expect("unknown",3,1,1,0);expect("unknown",3,2,1,2);expect("failed",3,0,3,0);
    expect("sent",3,3,0,2);expect("delivered",3,3,0,3);expect("sending",3,0,0,3);
    for(int sent=0;sent<3;sent++)if(SmsOutcome.canSync(SmsOutcome.status(3,sent,0,0)))throw new AssertionError("Partial callback must stay local");
    for(String status:new String[]{"sent","delivered","failed","unknown"})if(!SmsOutcome.canSync(status))throw new AssertionError("Result must sync: "+status);
    if(SmsOutcome.canSync("queued")||SmsOutcome.canSync(""))throw new AssertionError("Invalid cloud result");
    System.out.println("PASS: native single/multipart sending, incomplete callbacks, partial failure, full failure, and delivery aggregation.");
  }
}
