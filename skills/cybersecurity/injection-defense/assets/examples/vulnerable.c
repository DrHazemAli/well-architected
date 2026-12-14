#include <string.h>

void copy_name(char *destination, const char *source) {
    strcpy(destination, source);
    memcpy(destination, source, 8);
}
