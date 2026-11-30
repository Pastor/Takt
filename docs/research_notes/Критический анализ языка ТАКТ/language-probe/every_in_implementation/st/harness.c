#include <stdio.h>
#include "iec_std_lib.h"
#include "accessor.h"
TIME __CURRENT_TIME;
BOOL __DEBUG = 0;
#include "POUS.h"
#include "POUS.c"
int main(void) { EVERYINIMPLEMENTATION_data__ fb = {0}; EVERYINIMPLEMENTATION_init__(&fb, __BOOL_LITERAL(FALSE));
for(int i=0;i<20;i++){ __CURRENT_TIME.tv_sec=0; __CURRENT_TIME.tv_nsec=i*1000000; EVERYINIMPLEMENTATION_body__(&fb); printf("%d %lld %lld\n",i+1,(long long)fb.HOST0.TICKER0.T.value,(long long)fb.HOST0.O.value); } }
