// Package geo tells which country an IP address is registered in, from a
// database file, so no address is sent to anyone to find out.
package geo

import (
	"net/netip"

	"github.com/oschwald/maxminddb-golang/v2"
)

// DB is a country database in MaxMind's format, e.g. DB-IP's country lite.
type DB struct{ r *maxminddb.Reader }

// Open reads the database at path.
func Open(path string) (*DB, error) {
	r, err := maxminddb.Open(path)
	if err != nil {
		return nil, err
	}
	return &DB{r}, nil
}

// Country is ip's two-letter country code, or "" when it has none: it's not
// an address, it's a private one, or the database doesn't know it.
func (d *DB) Country(ip string) string {
	a, err := netip.ParseAddr(ip)
	if err != nil {
		return ""
	}
	var code string
	if err := d.r.Lookup(a.Unmap()).DecodePath(&code, "country", "iso_code"); err != nil || len(code) != 2 {
		return ""
	}
	return code
}
