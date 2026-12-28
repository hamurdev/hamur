hamur build --preset node
PORT=8080 HOST=0.0.0.0 node .output/server/index.mjs

# From another terminal
curl -i -H 'Accept-Encoding: gzip ; q = .5' http://localhost:8080/
