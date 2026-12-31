package hostmon

import (
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var getDiskFreeSpaceEx = syscall.NewLazyDLL("kernel32.dll").NewProc("GetDiskFreeSpaceExW")

func statSpace(p string) (space, bool) {
	ptr, err := syscall.UTF16PtrFromString(p)
	if err != nil {
		return space{}, false
	}
	var free, total, all uint64
	r, _, _ := getDiskFreeSpaceEx.Call(uintptr(unsafe.Pointer(ptr)), uintptr(unsafe.Pointer(&free)), uintptr(unsafe.Pointer(&total)), uintptr(unsafe.Pointer(&all)))
	if r == 0 {
		return space{}, false
	}
	return space{id: strings.ToLower(filepath.VolumeName(p)), free: free, total: total}, true
}
