package api

import (
	"encoding/json"
	"net/http"
)

// maxLookup is how many addresses one request may look up: as many as a log
// query returns rows.
const maxLookup = 2000

// Countries finds the country an IP address is in; "" when it's not known.
type Countries interface{ Country(ip string) string }

// geoRoutes answers which country each address in a list is in.
func geoRoutes(mux *http.ServeMux, opts Options) {
	mux.HandleFunc("POST /api/geo", func(w http.ResponseWriter, r *http.Request) {
		if opts.Countries == nil {
			apiError(w, http.StatusNotFound, "there's no country database; see --country-db")
			return
		}
		var body struct {
			IPs []string `json:"ips"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&body); err != nil {
			apiError(w, http.StatusBadRequest, "body must be JSON: "+err.Error())
			return
		}
		if len(body.IPs) > maxLookup {
			apiError(w, http.StatusBadRequest, "too many addresses at once")
			return
		}
		out := make(map[string]string, len(body.IPs))
		for _, ip := range body.IPs {
			if c := opts.Countries.Country(ip); c != "" {
				out[ip] = c
			}
		}
		writeJSON(w, map[string]any{"countries": out})
	})
}
