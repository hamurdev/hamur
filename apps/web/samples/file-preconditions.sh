curl -i -H 'If-Match: "old"' http://localhost:3000/robots.txt
curl -I -H 'If-Unmodified-Since: Sat, 01 Jan 2000 00:00:00 GMT' http://localhost:3000/robots.txt
tag=$(curl -sI http://localhost:3000/robots.txt | awk 'tolower($1) == "etag:" {sub(/\r$/, "", $2); print $2}')
curl -i --compressed -H "If-Match: $tag" http://localhost:3000/robots.txt
