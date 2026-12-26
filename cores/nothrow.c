/* For C++ cores that throw. WebAssembly here has no exceptions, so a throw ends the game instead. */
#include <stdlib.h>
void *__cxa_allocate_exception(unsigned long n) { return malloc(n); }
void __cxa_throw(void *a, void *b, void *c) { abort(); }
void __cxa_free_exception(void *a) {}
