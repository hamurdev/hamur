hamur upgrade --dry-run
hamur upgrade
hamur upgrade --to next --major
hamur typegen --set srcDir=. --set buildDir=generated
hamur cleanup --dry-run --set outputDir=dist
hamur cleanup
