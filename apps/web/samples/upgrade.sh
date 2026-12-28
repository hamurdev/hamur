hamur upgrade --dry-run
hamur upgrade
hamur upgrade --to next --major
# From a layer that contains an app in modules/shop
hamur typegen modules/shop
hamur typegen --set srcDir=. --set buildDir=generated
hamur cleanup --dry-run --set outputDir=dist
hamur cleanup
