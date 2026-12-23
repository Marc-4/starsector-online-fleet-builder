#!/usr/bin/env node
// Generates public/data/characters/skills/skill_descriptions.json from the
// game's skill sources. Effects live in Java script classes referenced by the
// .skill files, so the tooltip text has to be extracted from the sources.
//
// Usage: node scripts/generate-skill-descriptions.mjs <skills-src-dir>
//   <skills-src-dir> = extracted
//   com/fs/starfarer/api/impl/campaign/skills/*.java from the game's API jar
//   (e.g. `unzip starfarer.api.zip 'com/fs/starfarer/api/impl/campaign/skills/*'`).
//
// The output is committed; this script only needs to be re-run when the game
// data under public/data is updated.
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, "..")
const dataDir = path.join(root, "public/data/characters/skills")
const outFile = path.join(dataDir, "skill_descriptions.json")
const skillsSrc = process.argv[2]
if (!skillsSrc) {
  console.error("Pass the extracted skills source directory as the first argument.")
  process.exit(1)
}

// ---------- .skill parsing ----------
function stripComments(s) {
  return s
    .split("\n")
    .map((line) => {
      let inStr = false
      for (let i = 0; i < line.length; i++) {
        const c = line[i]
        if (c === '"') inStr = !inStr
        if (c === "#" && !inStr) return line.slice(0, i)
      }
      return line
    })
    .join("\n")
    .replace(/,\s*([}\]])/g, "$1")
}

function quoteBareValues(s) {
  return s.replace(
    /("[A-Za-z0-9_]+"(\s*:\s*))([A-Z_][A-Z0-9_]*)(?=[\s,\]}])/g,
    '$1"$3"'
  )
}

const skillSpecs = []
for (const f of readdirSync(dataDir).filter((f) => f.endsWith(".skill"))) {
  const raw = readFileSync(path.join(dataDir, f), "utf8")
  try {
    skillSpecs.push(JSON.parse(quoteBareValues(stripComments(raw))))
  } catch (e) {
    console.warn(`skip ${f}: ${e.message}`)
  }
}

// ---------- java parsing ----------
function stripJavaComments(src) {
  return src.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "")
}

function findClassBody(src, className) {
  const re = new RegExp(`class\\s+${className}\\b[^{]*\\{`)
  const m = re.exec(src)
  if (!m) return null
  let depth = 0
  for (let j = m.index + m[0].length - 1; j < src.length; j++) {
    if (src[j] === "{") depth++
    else if (src[j] === "}") {
      depth--
      if (depth === 0) return src.slice(m.index + m[0].length, j)
    }
  }
  return null
}

function findMethodBody(src, methodName) {
  const re = new RegExp(`${methodName}\\s*\\([^)]*\\)\\s*\\{`)
  const m = re.exec(src)
  if (!m) return null
  let depth = 0
  for (let j = m.index + m[0].length - 1; j < src.length; j++) {
    if (src[j] === "{") depth++
    else if (src[j] === "}") {
      depth--
      if (depth === 0) return src.slice(m.index + m[0].length, j)
    }
  }
  return null
}

function extractReturns(body) {
  const out = []
  const re = /return\s+([\s\S]*?);/g
  let m
  while ((m = re.exec(body))) out.push(m[1].replace(/\s+/g, " ").trim())
  return out
}

/** Replace scope identifiers outside string literals with their values. */
function substituteScope(expr, scope) {
  return expr
    .split(/("(?:[^"\\]|\\.)*")/)
    .map((part, i) => {
      if (i % 2 === 1) return part
      return part.replace(/\b([A-Za-z_]\w*)\b/g, (m0, name) => {
        const v = scope[name]
        if (v === undefined) return m0
        return `(${typeof v === "string" ? JSON.stringify(v) : v})`
      })
    })
    .join("")
}

/** Evaluate the subset of Java expressions used by getEffectDescription. */
function evalExpr(expr, scope) {
  let e = expr
  e = e.replace(/(\d+(?:\.\d+)?)[fF]\b/g, "$1")
  e = e.replace(/Strings\.X/g, '"×"')
  e = e.replace(/\(int\)\s*Math\.round\s*\(/g, "Math.round(")
  e = e.replace(/\(int\)\s*([A-Za-z_]\w*)/g, "Math.trunc($1)")
  e = e.replace(/\(int\)\s*\(/g, "Math.trunc(")
  e = e.replace(/\((?:float|double)\)/g, "")
  e = substituteScope(e, scope)
  const fn = new Function(`"use strict"; return (${e});`)
  return fn()
}

function parseConstants(src) {
  const consts = {}
  const re = /static\s+(?:final\s+)?(?:float|int|double)\s+(\w+)\s*=\s*([^;]+);/g
  let m
  while ((m = re.exec(src))) consts[m[1]] = m[2].trim()
  for (let pass = 0; pass < 6; pass++) {
    for (const [k, v] of Object.entries(consts)) {
      if (typeof v !== "string") continue
      try {
        const val = evalExpr(v, consts)
        if (typeof val === "number") consts[k] = String(val)
      } catch {}
    }
  }
  return consts
}

/** Replay simple local assignments (`float max = 0f; max += X;`) into scope. */
function buildScope(methodBody, consts) {
  const scope = { ...consts }
  const re =
    /(?:float|int|double|long|String)\s+(\w+)\s*=\s*([^;]+);|(\w+)\s*\+=\s*([^;]+);|(\w+)\s*=\s*([^;=]+);/g
  let m
  while ((m = re.exec(methodBody))) {
    try {
      if (m[1]) scope[m[1]] = evalExpr(m[2], scope)
      else if (m[3] && scope[m[3]] !== undefined)
        scope[m[3]] = scope[m[3]] + evalExpr(m[4], scope)
      else if (m[5] && scope[m[5]] !== undefined)
        scope[m[5]] = evalExpr(m[6], scope)
    } catch {}
  }
  return scope
}

// ---------- extract ----------
const results = {}
let resolved = 0
for (const spec of skillSpecs) {
  const entry = { base: [], elite: [] }
  const seen = new Set()
  const sources = new Map()
  for (const g of spec.effectGroups ?? []) {
    const elite = g.name === "Elite" || (g.requiredSkillLevel ?? 1) >= 2
    for (const eff of g.effects ?? []) {
      const m = /\.skills\.([A-Za-z0-9_]+)\$([A-Za-z0-9_]+)/.exec(eff.script ?? "")
      if (!m) continue
      const [, className, inner] = m
      if (!sources.has(className)) {
        try {
          sources.set(
            className,
            stripJavaComments(
              readFileSync(path.join(skillsSrc, `${className}.java`), "utf8")
            )
          )
        } catch {
          sources.set(className, null)
        }
      }
      const src = sources.get(className)
      if (!src) continue
      const classBody = findClassBody(src, inner)
      if (!classBody) continue
      const method = findMethodBody(classBody, "getEffectDescription")
      if (!method) continue
      const scope = buildScope(method, parseConstants(src))
      for (const ret of extractReturns(method)) {
        if (ret === "null") continue
        try {
          const value = evalExpr(ret, scope)
          if (typeof value === "string" && value.trim() && !seen.has(value)) {
            seen.add(value)
            resolved++
            entry[elite ? "elite" : "base"].push(value)
          }
        } catch {}
      }
    }
  }
  if (entry.base.length || entry.elite.length) results[spec.id] = entry
}

writeFileSync(outFile, JSON.stringify(results, null, 2) + "\n")
console.log(
  `Wrote effects for ${Object.keys(results).length}/${skillSpecs.length} skills (${resolved} descriptions) to ${path.relative(root, outFile)}`
)
