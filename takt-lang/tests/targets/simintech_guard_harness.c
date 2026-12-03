#include <assert.h>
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
    int32_t count = 0;
    void *addresses[] = {&count};
    void *state = calloc(1, ss), *local = calloc(1, ls), *saved = malloc(ss);
    assert(INIT_FUNC(ARGS(0)) == 0);
    int failed = 0;
    for (int tick = 0; tick < 10; ++tick) {
        double t = tick * 0.001;
        int32_t before = count;
        memcpy(saved, state, ss);
        int rc = RUN_FUNC(3, ARGS(t));
        if (rc) {
            failed = 1;
            assert(rc == 1 && count == before && memcmp(saved, state, ss) == 0);
            assert(STATE_FUNC(6, ARGS(t)) == 0 && memcmp(saved, state, ss) == 0);
            break;
        }
        assert(STATE_FUNC(6, ARGS(t)) == 0);
    }
    assert(failed);
    free(state); free(local); free(saved);
    return 0;
}
