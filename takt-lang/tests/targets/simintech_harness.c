/* Tests the public DLL ABI against an independent direct C invocation. */
#include <assert.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "probe_simintech.h"
#define ProbeProbe_reset direct_child_reset
#define Probe_init direct_init
#define Probe_tick direct_tick
#define Probe_reset direct_reset
#define Probe_is_done direct_is_done
#include "probe.c"
#undef Probe_init
#undef Probe_tick
#undef Probe_reset
#undef Probe_is_done

static uint8_t enabled = 1;
static int32_t direct_count;
static bool read_bit(Probe_In_BitPort port, uint8_t index, void *ud) {
    (void)port; (void)index; (void)ud; return enabled != 0;
}
static void write_numeric(Probe_Out_NumericPort port, uint8_t index, int64_t value, void *ud) {
    (void)port; (void)index; (void)ud; direct_count = (int32_t)value;
}
#define ARGS(t, a, s, l) 0.01, (t), (a), NULL, NULL, NULL, NULL, (s), NULL, (l), NULL, NULL
int main(void) {
    int ne, nd, na, ns, nc, ss, cs, ls, dd, ad;
    void *ei, *di, *ai, *si, *ci, *object;
    unsigned int hash;
    assert(INFO_FUNC(&ne,&nd,&na,&ns,&nc,&ss,&cs,&ls,&dd,&ad,
        &ei,&di,&ai,&si,&ci,NULL,&hash,NULL,&object) == 0);
    assert(ne == 2 && ns == 1 && nd == 0 && na == 0 && nc == 0 && dd == 0 && ad == 0);
    assert(di == NULL && ai == NULL && ci == NULL && object == NULL && cs == 0);
    sit_var_info *ports = ei;
    assert(strcmp(ports[0].name, "input:0") == 0 && ports[0].data_type == 1 && ports[0].data_size == 1);
    assert(strcmp(ports[1].name, "out:0") == 0 && ports[1].data_type == 2 && ports[1].index == 1);
    void *state = calloc(1, (size_t)ss), *local = calloc(1, (size_t)ls);
    void *state2 = calloc(1, (size_t)ss), *local2 = calloc(1, (size_t)ls);
    void *snapshot = malloc((size_t)ss);
    int32_t count = -1, count2 = -1;
    uint8_t disabled = 0;
    void *addresses[] = {&enabled, &count};
    void *addresses2[] = {&disabled, &count2};
    Probe direct = {0}; direct.read_bit = read_bit; direct.write_numeric = write_numeric;
    direct_init(&direct);
    assert(INIT_FUNC(ARGS(0,addresses,state,local)) == 0 && count == direct_count);
    assert(INIT_FUNC(ARGS(0,addresses2,state2,local2)) == 0 && count2 == 0);
    for (int tick = 0; tick < 5; ++tick) {
        double time = tick * 0.01;
        direct_tick(&direct);
        for (int repeat = 0; repeat < 4; ++repeat) {
            assert(RUN_FUNC(2, ARGS(time,addresses,state,local)) == 0);
            assert(count == direct_count);
        }
        assert(RUN_FUNC(3, ARGS(time,addresses,state,local)) == 0 && count == direct_count);
        assert(STATE_FUNC(6, ARGS(time,addresses,state,local)) == 0);
        assert(STATE_FUNC(6, ARGS(time,addresses,state,local)) == 0);
        assert(RUN_FUNC(3, ARGS(time,addresses,state,local)) == 0 && count == direct_count);
        assert(RUN_FUNC(3, ARGS(time,addresses2,state2,local2)) == 0 && count2 == 0);
        assert(STATE_FUNC(3, ARGS(time,addresses2,state2,local2)) == 0);
    }
    memcpy(snapshot, state, (size_t)ss);
    int32_t saved = count;
    assert(RUN_FUNC(3, ARGS(0.05,addresses,state,local)) == 0);
    assert(STATE_FUNC(6, ARGS(0.05,addresses,state,local)) == 0);
    assert(RUN_FUNC(3, ARGS(0.06,addresses,state,local)) == 0);
    memcpy(state, snapshot, (size_t)ss);
    assert(STATE_FUNC(6, ARGS(0.06,addresses,state,local)) == 1);
    count = -100;
    assert(RUN_FUNC(10, ARGS(0.04,addresses,state,local)) == 0 && count == saved);
    assert(RUN_FUNC(3, ARGS(0.03,addresses,state,local)) == 1);
    assert(RUN_FUNC(3, ARGS(NAN,addresses,state,local)) == 1);
    assert(RUN_FUNC(99, ARGS(0.05,addresses,state,local)) == 1);
    enabled = 2;
    assert(RUN_FUNC(3, ARGS(0.05,addresses,state,local)) == 1);
    assert(STATE_FUNC(6, ARGS(0.05,addresses,state,local)) == 0);
    assert(RUN_FUNC(10, ARGS(0.04,addresses,state,local)) == 0 && count == saved);
    enabled = 1;
    assert(INIT_FUNC(ARGS(1,addresses,state,local)) == 0);
    assert(RUN_FUNC(3, ARGS(0.5,addresses,state,local)) == 1);
    assert(INIT_FUNC(ARGS(0,addresses,state,local)) == 0 && count == 0);
    free(state); free(state2); free(local); free(local2); free(snapshot);
    return 0;
}
