#!/bin/sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home
export GRADLE_USER_HOME=/private/tmp/takt-750-gradle
cd /Users/pastor/.codex/worktrees/4188/Takt/extensions/intellij-takt || exit 1
exec ./gradlew --offline --init-script /private/tmp/takt-750-gradle-init.gradle --max-workers=2 --no-daemon --no-configuration-cache -Porg.gradle.java.installations.paths=/private/tmp/takt-750-gradle/caches/9.7.0/transforms/f7989f4ea60a9978e76f6709ee9c5fd5/transformed/ideaIC-2024.2.5-aarch64/jbr/Contents/Home -Porg.gradle.java.installations.auto-download=false "$@"
