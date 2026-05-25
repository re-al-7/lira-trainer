#!/usr/bin/env bash

input=$(cat)

# --- Data extraction ---
cwd=$(echo "$input" | jq -r '.workspace.current_dir // .cwd // ""')
model=$(echo "$input" | jq -r '.model.display_name // ""')
used=$(echo "$input" | jq -r '.context_window.used_percentage // empty')

# --- Folder name ---
folder=$(basename "$cwd")

# --- Git branch (skip optional locks) ---
branch=""
if git -C "$cwd" rev-parse --git-dir >/dev/null 2>&1; then
  branch=$(git -C "$cwd" -c core.hooksPath=/dev/null symbolic-ref --short HEAD 2>/dev/null)
fi

# --- Context progress bar ---
bar_str=""
if [ -n "$used" ]; then
  pct=$(printf "%.0f" "$used")
  filled=$(( pct / 5 ))
  empty=$(( 20 - filled ))
  bar_fill=$(printf '#%.0s' $(seq 1 "$filled") 2>/dev/null)
  bar_empty=$(printf '\055%.0s' $(seq 1 "$empty") 2>/dev/null)

  if [ "$pct" -ge 80 ]; then
    color="\033[0;31m"
  elif [ "$pct" -ge 50 ]; then
    color="\033[0;33m"
  else
    color="\033[0;36m"
  fi
  reset="\033[0m"
  bar_str=$(printf "${color}[${bar_fill}${bar_empty}]${reset} ${pct}%%")
fi

# --- Assemble status line ---
# Folder (blue bold)
out=$(printf "\033[1;34m%s\033[0m" "$folder")

# Git branch (magenta)
if [ -n "$branch" ]; then
  out=$(printf "%s \033[0;35m(%s)\033[0m" "$out" "$branch")
fi

# Model name (dim white)
if [ -n "$model" ]; then
  out=$(printf "%s \033[2;37m%s\033[0m" "$out" "$model")
fi

# Context progress bar
if [ -n "$bar_str" ]; then
  out=$(printf "%s %b" "$out" "$bar_str")
fi

printf "%b\n" "$out"
