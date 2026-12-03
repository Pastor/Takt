#include <assert.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "probe_simintech.h"
#define ARGS(t) 0.001, (t), addresses, NULL, NULL, NULL, NULL, state, NULL, local, NULL, NULL
int main(void) {
    int ne, nd, na, ns, nc, ss, cs, ls, dd, ad;
    void *ei, *di, *ai, *si, *ci, *object; unsigned int hash;
    assert(INFO_FUNC(&ne,&nd,&na,&ns,&nc,&ss,&cs,&ls,&dd,&ad,
        &ei,&di,&ai,&si,&ci,NULL,&hash,NULL,&object) == 0);
    assert(ne == 8);
    sit_var_info *ports = ei;
    uint64_t *values = calloc(ne, sizeof(uint64_t));
    void **addresses = calloc(ne, sizeof(void*));
    void *state = calloc(1, ss), *local = calloc(1, ls);
    int real = -1, mode = -1, output = -1;
    for (int i = 0; i < ne; ++i) {
        assert(ports[i].index == i && ports[i].data_size <= 8);
        addresses[i] = values + i;
        memcpy(addresses[i], ports[i].default_ptr, ports[i].data_size);
        if (ports[i].direction == 1) { output = i; continue; }
        if (strstr(ports[i].description, ".bits")) {
            assert(ports[i].data_type == 1); *(uint8_t*)addresses[i] = 1;
        } else if (strstr(ports[i].description, ".nums")) {
            assert(ports[i].data_type == 7); int16_t v = 4; memcpy(addresses[i], &v, sizeof(v));
        } else if (strstr(ports[i].description, ".real")) {
            assert(ports[i].data_type == 4); float v = 2; memcpy(addresses[i], &v, sizeof(v)); real = i;
        } else if (strstr(ports[i].description, ".mode")) {
            assert(ports[i].data_type == 12); *(uint8_t*)addresses[i] = 1; mode = i;
        }
    }
    assert(real >= 0 && mode >= 0 && output >= 0);
    assert(INIT_FUNC(ARGS(0)) == 0);
    for (int i = 0; i < 3; ++i) {
        assert(RUN_FUNC(3, ARGS(i * 0.001)) == 0);
        assert(STATE_FUNC(6, ARGS(i * 0.001)) == 0);
    }
    int32_t result; memcpy(&result, addresses[output], sizeof(result)); assert(result == 6);
    *(uint8_t*)addresses[mode] = 255;
    assert(RUN_FUNC(3, ARGS(0.003)) == 1);
    *(uint8_t*)addresses[mode] = 1;
    float nan = NAN; memcpy(addresses[real], &nan, sizeof(nan));
    assert(RUN_FUNC(3, ARGS(0.003)) == 1);
    free(values); free(addresses); free(state); free(local);
    return 0;
}
