import java.nio.file.*;
public class ScannerProbe {
 public static void main(String[] args) throws Exception {
  String text=Files.readString(Path.of(args[0]));
  Class<?> c=Class.forName("org.takt.intellij.navigation.TaktSymbolScanner");
  var declarations=(java.util.List<?>)c.getMethod("scan",CharSequence.class).invoke(c.getField("INSTANCE").get(null),text);
  System.out.println("scanner="+c.getProtectionDomain().getCodeSource().getLocation());
  System.out.println("declarations="+declarations);
  for(String name:new String[]{"PidState","field_only","arg_only","Level","loop_pid"}) {
   var matches=new java.util.ArrayList<>();
   for(Object d:declarations) if(name.equals(d.getClass().getMethod("getName").invoke(d))) matches.add(d);
   System.out.println("lookup="+name+" matches="+matches);
  }
 }
}
