# Use a cookie jar from a signed-in draft session on a Worker that runs first.
curl -i -b cookies.txt -H 'If-Match: "published"' "$ORIGIN/post"
