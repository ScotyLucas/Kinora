//go:build !windows

package hostmon

import (
	"fmt"
	"os"
	"syscall"
)

func statSpace(p string) (space, bool) {
	var fs syscall.Statfs_t
	if err := syscall.Statfs(p, &fs); err != nil {
		return space{}, false
	}
	size := uint64(fs.Bsize)
	sp := space{free: uint64(fs.Bavail) * size, total: uint64(fs.Blocks) * size, id: p}
	if fi, err := os.Stat(p); err == nil {
		if st, ok := fi.Sys().(*syscall.Stat_t); ok {
			sp.id = fmt.Sprint(st.Dev)
		}
	}
	return sp, true
}
