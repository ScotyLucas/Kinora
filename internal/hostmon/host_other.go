//go:build !linux

package hostmon

import "time"

// Outside Linux only the free space is known.
func readCounters() counters { return counters{at: time.Now()} }
func readMemory() *Memory    { return nil }
func readCPUTemp() *float64  { return nil }
func readGPU() *GPU          { return nil }
func deviceOf(string) string { return "" }
