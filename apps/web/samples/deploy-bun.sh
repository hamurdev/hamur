hamur build
PORT=8080 HOST=0.0.0.0 bun .output/server/index.mjs

# In another terminal, use the URL of a shared client file from the page.
curl -I "http://localhost:8080/_hamur/$ENTRY"
curl -i --range 2-5 "http://localhost:8080/_hamur/$ENTRY"
curl -i -H 'Range: bytes=-0' "http://localhost:8080/_hamur/$ENTRY"
