//go:build windows

package platform

import (
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	spiGetHighContrast        = 0x0042
	spiGetClientAreaAnimation = 0x1042
	hcfHighContrastOn         = 0x1
)

type highContrast struct {
	cbSize            uint32
	dwFlags           uint32
	lpszDefaultScheme *uint16
}

// processNames is a CreateToolhelp32Snapshot walk: lower-case image names, nothing spawned.
func processNames() []string {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil
	}
	defer windows.CloseHandle(snap)
	var pe windows.ProcessEntry32
	pe.Size = uint32(unsafe.Sizeof(pe))
	var out []string
	if err := windows.Process32First(snap, &pe); err != nil {
		return nil
	}
	for {
		out = append(out, strings.ToLower(windows.UTF16ToString(pe.ExeFile[:])))
		if err := windows.Process32Next(snap, &pe); err != nil {
			break
		}
	}
	return out
}

// textScale reads HKCU\Software\Microsoft\Accessibility\TextScaleFactor (a percentage, 100 to 225); 0 if unset.
func textScale() float64 {
	k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Accessibility`, registry.QUERY_VALUE)
	if err != nil {
		return 0
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue("TextScaleFactor")
	if err != nil || v == 0 {
		return 0
	}
	return float64(v) / 100
}

func collectRaw() rawAT {
	r := rawAT{Platform: "windows", Procs: processNames(), ScreenReaderFlag: screenReaderActive(), TextScale: textScale()}
	var hc highContrast
	hc.cbSize = uint32(unsafe.Sizeof(hc))
	if ok, _, _ := procSystemParametersInfoW.Call(spiGetHighContrast, uintptr(hc.cbSize), uintptr(unsafe.Pointer(&hc)), 0); ok != 0 {
		r.HighContrast = hc.dwFlags&hcfHighContrastOn != 0
	}
	var anim int32 = 1
	if ok, _, _ := procSystemParametersInfoW.Call(spiGetClientAreaAnimation, 0, uintptr(unsafe.Pointer(&anim)), 0); ok != 0 {
		r.ReduceMotion = anim == 0
	}
	return r
}
