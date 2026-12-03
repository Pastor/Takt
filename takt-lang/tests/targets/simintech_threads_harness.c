#include <assert.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include "probe_simintech.h"
#define ARGS(t) 0.001, (t), addresses, NULL, NULL, NULL, NULL, state, NULL, local, NULL, NULL
static void *worker(void *argument) {
    int n[10]; void *p[5], *object; unsigned int hash;
    assert(INFO_FUNC(n,n+1,n+2,n+3,n+4,n+5,n+6,n+7,n+8,n+9,
        p,p+1,p+2,p+3,p+4,NULL,&hash,NULL,&object) == 0);
    uint8_t enabled = argument != NULL;
    int32_t count = 0;
    void *addresses[] = {&enabled, &count};
    void *state = calloc(1,n[5]), *local = calloc(1,n[7]);
    assert(INIT_FUNC(ARGS(0)) == 0);
    for (int tick = 0; tick < 100; ++tick) {
        double time = tick * 0.001;
        if (argument && tick % 10 == 0) {
            enabled = 2; assert(RUN_FUNC(3, ARGS(time)) == 1); enabled = 1;
        }
        for (int preview = 0; preview < 3; ++preview)
            assert(RUN_FUNC(2, ARGS(time)) == 0);
        assert(STATE_FUNC(6, ARGS(time)) == 0);
        if (!argument) assert(count == 0);
    }
    if (argument) assert(count > 0);
    free(state); free(local); return NULL;
}
int main(void) {
    pthread_t a, b;
    assert(pthread_create(&a, NULL, worker, (void*)(uintptr_t)1) == 0);
    assert(pthread_create(&b, NULL, worker, NULL) == 0);
    assert(pthread_join(a, NULL) == 0 && pthread_join(b, NULL) == 0);
    return 0;
}
