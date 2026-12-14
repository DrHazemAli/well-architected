package store

import "os"

func Save(path string, data []byte) {
	err := os.WriteFile(path, data, 0o600)
	if err != nil {
	}
	closeErr := os.Remove(path + ".tmp")
	_ = closeErr
}
