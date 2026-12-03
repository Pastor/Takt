#include <assert.h>
#include <stdint.h>
#include <stdlib.h>
#include "probe_simintech.h"
#define Probe_init direct_init
#define Probe_tick direct_tick
#define Probe_reset direct_reset
#define Probe_is_done direct_is_done
#include "probe.c"
#undef Probe_init
#undef Probe_tick
#undef Probe_reset
#undef Probe_is_done
static uint8_t expected;
static uint64_t milliseconds;
static uint64_t now_ms(void *ud) { (void)ud; return milliseconds; }
static void write_bit(Probe_Out_BitPort port, uint8_t index, bool v, void *ud) {
    (void)port; (void)index; (void)ud; expected = v;
}
#define ARGS(t) 0.001, (t), addresses, NULL, NULL, NULL, NULL, state, NULL, local, NULL, NULL
int main(void) {
    int ne, nd, na, ns, nc, ss, cs, ls, dd, ad;
    void *ei, *di, *ai, *si, *ci, *object; unsigned int hash;
    assert(INFO_FUNC(&ne,&nd,&na,&ns,&nc,&ss,&cs,&ls,&dd,&ad,
        &ei,&di,&ai,&si,&ci,NULL,&hash,NULL,&object) == 0);
    uint8_t done = 0;
    void *addresses[] = {&done};
    void *state = calloc(1, ss), *local = calloc(1, ls);
    Probe direct = {0}; direct.write_bit = write_bit; direct.now_ms = now_ms;
    direct_init(&direct);
    assert(INIT_FUNC(ARGS(0)) == 0);
    for (int tick = 0; tick < 25; ++tick) {
        double t = tick * 0.001;
        milliseconds = (uint64_t)(t * 1000);
        direct_tick(&direct);
        for (int repeat = 0; repeat < 3; ++repeat)
            assert(RUN_FUNC(2, ARGS(t)) == 0 && done == expected);
        assert(STATE_FUNC(6, ARGS(t)) == 0);
    }
    assert(done == 1);
    free(state); free(local);
    return 0;
}
