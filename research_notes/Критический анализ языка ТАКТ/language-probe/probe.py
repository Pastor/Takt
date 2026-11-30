from pathlib import Path
import subprocess
import os
import shutil
import tempfile
base=Path(__file__).resolve().parent
repo=base.parents[2]
prefix=Path(os.environ.get('IEC2C_PREFIX',str(Path.home()/'.local')))
lib=prefix/'share/matiec/lib'
iec2c=str(prefix/'bin/iec2c')
# Build the current checkout, never rely on an unrelated existing binary.
env=os.environ.copy(); env['CARGO_TARGET_DIR']=str(repo/'target/precheck')
subprocess.run(['cargo','build','--offline','--locked','--all-features','-p','takt-lang','--bin','taktc'],cwd=repo,env=env,check=True)
taktc=repo/'target/precheck/debug/taktc'
def run(args,d,log):
 p=subprocess.run(args,cwd=d,capture_output=True,text=True); (d/log).write_text(p.stdout+p.stderr); print(log,p.returncode)
 if p.returncode: raise RuntimeError((p.stdout+p.stderr)[-1000:])
 return p.stdout
for case,root,child,port in [('time_in_implementation','TIMEINIMPLEMENTATION','HEATER0','H'),('every_in_implementation','EVERYINIMPLEMENTATION','TICKER0','T')]:
 for target in ['st','sv']:
  out=base/case/target; out.mkdir(parents=True,exist_ok=True)
  run([str(taktc),'compile',str(repo/'takt-sim/tests/data/eval'/(case+'.takt')),'-t',target,'-o',str(out)],out,'compile.log')
 d=base/case/'st'
 run([iec2c,'-I',str(lib),str(d/(case+'.st'))],d,'matiec.log')
 (d/'harness.c').write_text('''#include <stdio.h>
#include "iec_std_lib.h"
#include "accessor.h"
TIME __CURRENT_TIME;
BOOL __DEBUG = 0;
#include "POUS.h"
#include "POUS.c"
int main(void) { ROOT_data__ fb = {0}; ROOT_init__(&fb, __BOOL_LITERAL(FALSE));
for(int i=0;i<20;i++){ __CURRENT_TIME.tv_sec=0; __CURRENT_TIME.tv_nsec=i*1000000; ROOT_body__(&fb); printf("%d %lld %lld\\n",i+1,(long long)fb.HOST0.CHILD.PORT.value,(long long)fb.HOST0.O.value); } }
'''.replace('ROOT',root).replace('CHILD',child).replace('PORT',port))
 run(['cc','-std=c99','-w','-I',str(lib/'C'),'-I',str(d),str(d/'harness.c'),'-o',str(d/'run')],d,'cc.log')
 print(case,'ST\n'+run([str(d/'run')],d,'trace.txt'))
 for name in ['run','POUS.c','POUS.h','GLOBALS.h','LOCATED_VARIABLES.h']:
  (d/name).unlink(missing_ok=True)
 d=base/case/'sv'
 (d/'tb.sv').write_text('''module tb;
logic clk=0,rst_n=0; logic [7:0] time_ms=0; logic [7:0] PORT,o; logic is_done;
CASE dut(.clk(clk),.rst_n(rst_n),.en(1'b1),.time_ms(time_ms),.PORT(PORT),.o(o),.is_done(is_done));
always #5 clk=~clk;
initial begin
@(negedge clk); rst_n=1;
for(int i=0;i<20;i++) begin time_ms=i; @(posedge clk); #1 $display("%0d %0d %0d",i+1,PORT,o); @(negedge clk); end
$finish; end
endmodule
'''.replace('CASE',case).replace('PORT',port.lower()))
 builddir=Path(tempfile.mkdtemp(prefix='takt733-',dir='/private/tmp'))
 run(['verilator','--Mdir',str(builddir),'--binary','-j','4','--timing','-Wno-fatal','--top-module','tb','tb.sv',case+'.sv','-o','simtb'],d,'verilator.log')
 print(case,'SV\n'+run([str(builddir/'simtb')],d,'trace.txt'))
 shutil.rmtree(builddir)
