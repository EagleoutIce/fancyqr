#!/usr/bin/env texlua

-- l3build check           runs the tests
-- l3build doc             compiles the manual
-- l3build scan            scans random codes of every style
-- l3build site            builds the web page into build/site, `serve` shows it
-- l3build tag vX.Y        sets version and date, then commits, tags and pushes
-- l3build release         tests, packs and checks the CTAN upload, sends nothing
-- l3build upload          sends it to CTAN
bundle = ""
module = "fancyqr"
ctanpkg = module
-- TMPDIR is unset (or empty) on the CI runners, and `l3build check` has to put
-- its output somewhere the workflow can pick it up from
builddir = os.getenv("TMPDIR")
if not builddir or builddir == "" then builddir = "build" end

packagedate = os.date("!%Y-%m-%d")

-- os.execute returns a boolean or the exit code, by the version of Lua
function succeeds(cmd)
    local ok = os.execute(cmd)
    return ok == true or ok == 0
end

-- l3build keeps its own versions of these to itself
local function readfile(name)
    local file = assert(io.open(name, "rb"))
    local content = file:read("a")
    file:close()
    return content
end
local function writefile(name, content)
    local file = assert(io.open(name, "wb"))
    file:write(content)
    file:close()
end

function git(...)
    local args = {...}
    table.insert(args, 1, 'git')
    local cmd = table.concat(args, ' ')
    print('Executing:', cmd)
    os.execute(cmd)
end

-- replace version tags in .sty and -doc.tex files, l3build calls this before the hook
tagfiles = {"*.sty", "*-doc.tex"}
function update_tag(file, content, tagname, tagdate)
    tagdate = string.gsub(packagedate, "-", "/")
    if string.match(file, "%.sty$") then
        content = string.gsub(content, "\\ProvidesPackage{(.-)}%[%d%d%d%d%/%d%d%/%d%d version v%d%.%d+",
            "\\ProvidesPackage{%1}[" .. tagdate .. " version " .. tagname)
        return content
    elseif string.match(file, "%-doc%.tex$") then
        -- the version sits in the title block, not in \date
        content = string.gsub(content, "Version v%d%.%d+ \\textendash{} %d%d%d%d%/%d%d%/%d%d",
            "Version " .. tagname .. " \\textendash{} " .. tagdate)
        -- and the entry of the version history
        content = string.gsub(content, "\\ForVersion{" .. string.gsub(tagname, "^v", "") .. "}{unreleased}",
            "\\ForVersion{" .. string.gsub(tagname, "^v", "") .. "}{" .. packagedate .. "}")
        return content
    end
    return content
end

-- only the maintainer's checkout has it (it holds the upload token); `check`
-- must still run on CI, where the file is absent
if fileexists("build-private.lua") then
    dofile("build-private.lua")
end

function tag_hook(tagname)
    -- fail if tagname is missing
    if not tagname then
        print("No tagname provided, please use 'l3build tag <tagname>'")
        return
    end
    -- fail if tag already exists locally
    if succeeds("git rev-parse -q --verify refs/tags/" .. tagname) then
        print("Tag '" .. tagname .. "' already exists locally")
        return
    end
    -- the heading of the hand-written changelog entry
    local log = readfile("CHANGELOG.md")
    log = string.gsub(log, "## " .. tagname .. " %(unreleased%)",
        "## [" .. tagname .. "](https://github.com/EagleoutIce/" .. module .. "/tree/" .. tagname .. ") (" .. packagedate .. ")")
    writefile("CHANGELOG.md", log)
    git("add", "*.sty")
    git("add", "*-doc.tex")
    -- the changelog is generated only with the token of build-private.lua
    if token then
        os.execute("github_changelog_generator --user EagleoutIce --future-release \"" .. tagname .. "\" --project \"" .. module .. "\" --token \"" .. token .. "\"")
    end
    git("add", "CHANGELOG.md")
    git("status")
    -- ask for verification if the tag is correct and all is updated correctly
    print("Please verify the changes and commit the changes with the tag '" .. tagname .. "'")
    print("Press any key to continue...")
    io.read()
    
    git("commit -S -m 'step version " .. tagname .. "'")
    git("tag", tagname)
    git("push", "--tags")
    git("push")
end

-- collecting files for ctan
typesetfiles = { module .. "-doc.tex" }
-- the manual externalizes its codes, see the key externalize
typesetopts = "-interaction=nonstopmode -shell-escape"
docfiles = { module .. "-doc.ist", "qr-example.tex", "qr-minimal.tex" }
indexstyle = module .. "-doc.ist"
-- the manual highlights its listings with xlistings (a git submodule)
function docinit_hook()
    cp("xlistings.sty", "xlistings", typesetdir)
    cp("code-link.sty", "xlistings", typesetdir)
    cp("*.cfg", "xlistings/langs", typesetdir)
    return 0
end

textfiles = {"README.md", "LICENSE", "CHANGELOG.md"}
ctanreadme = "README.md"

-- the package is the .sty and its style files; the manual's source ships with
-- the sources
installfiles = {"*.sty", "*.code"}
sourcefiles = {"*.sty", "*.code", module .. "-doc.tex"}
unpackfiles = {}

-- Release a TDS-style zip
packtdszip = false

-- Preserve structure for CTAN
flatten = true

-- the version of fancyqr.sty, and what CHANGELOG.md says about it in its first
-- paragraph, which is what CTAN announces
local version = readfile(module .. ".sty"):match("\\ProvidesPackage{.-}%[%S+ version (v[%d.]+)")
local function announcement()
    local entry = ("\n" .. readfile("CHANGELOG.md")):match("\n## %[?" .. version:gsub("%p", "%%%0") .. "[^\n]*\n(.-)\n## ") or ""
    for paragraph in (entry .. "\n\n"):gmatch("%s*(.-)\n\n") do
        if paragraph ~= "" and not paragraph:match("^[%[*-]") then return (paragraph:gsub("\n", " ")) end
    end
end

-- every address once: the web page, the repository and its issues
local repository = "https://github.com/EagleoutIce/" .. module
uploadconfig = {
    pkg          = ctanpkg,
    version      = version,
    author       = "Florian Sihler",
    uploader     = "Florian Sihler",
    email        = "florian.sihler@uni-ulm.de",
    license      = "lppl1.3c",
    summary      = "Fancy QR-Codes with the qrcode package",
    ctanPath     = "/macros/latex/contrib/" .. ctanpkg,
    home         = "https://eagleoutice.github.io/" .. module .. "/",
    repository   = repository,
    bugtracker   = repository .. "/issues",
    announcement = announcement(),
    note         = "Built with l3build; the manual needs the xlistings package from "
        .. "https://github.com/EagleoutIce/xlistings to be rebuilt.",
    update       = true,
}

-- fancyqr.sty and the fancyqr-style-*.code files are part of `installfiles`,
-- so every check runs against the copies from this repository and not against
-- whatever is installed in the TeX tree
testfiledir    = "tests"
supportdir     = testfiledir .. "/support"
checksuppfiles = {"*.sty"}
checkengines   = {"pdftex"}
stdengine      = "pdftex"
checkformat    = "latex"
-- text beyond ASCII is handled differently by every engine
checkconfigs   = {"build", "config-unicode"}

cleanfiles = { module .. "-ctan.curlopt", module .. "-ctan.zip"}

-- `l3build scan` draws random codes over all styles and scans them with zxing
-- and ZBar, see tests/scan/scancheck.py; SCAN_COUNT, SCAN_DPI (e.g. "100 300")
-- and SCAN_STYLES narrow it, or names as in `l3build scan 100 castle 150dpi`;
-- SCAN_PYTHON picks the interpreter that has zxing-cpp
target_list = target_list or {}
target_list.scan = {
    desc = "Scans random codes of every style with zxing and ZBar",
    func = function()
        local function opt(name, flag)
            local v = os.getenv(name)
            return (v and v ~= "") and (" " .. flag .. " " .. v) or ""
        end
        -- names on the command line: a number is the count, NNNdpi a resolution,
        -- anything else a style, as in `l3build scan 100 castle 150dpi`
        local count, dpis, styles = nil, {}, {}
        for _, n in ipairs(options["names"] or {}) do
            if n:match("^%d+$") then count = n
            elseif n:match("^%d+dpi$") then dpis[#dpis + 1] = n:gsub("dpi$", "")
            else styles[#styles + 1] = n end
        end
        local cmd = (os.getenv("SCAN_PYTHON") or "python3") .. " tests/scan/scancheck.py"
            .. (count and (" --count " .. count) or opt("SCAN_COUNT", "--count"))
            .. (#dpis > 0 and (" --dpi " .. table.concat(dpis, " ")) or opt("SCAN_DPI", "--dpi"))
            .. (#styles > 0 and (" --styles " .. table.concat(styles, " ")) or opt("SCAN_STYLES", "--styles"))
        print("Executing: " .. cmd)
        local ok, _, code = os.execute(cmd)
        return (ok == true or ok == 0) and 0 or (code or 1)
    end
}

-- the web page, see web/; none of it goes to CTAN
for name, script in pairs({site = "build.sh", serve = "serve.sh"}) do
    target_list[name] = {
        desc = name == "site" and "Builds the web page into build/site" or "Builds and shows the web page locally",
        func = function() return succeeds("bash web/" .. script) and 0 or 1 end
    }
end

-- all that comes before an upload, without sending anything
target_list.release = {
    desc = "Tests and packs the release and checks it for CTAN, sends nothing",
    func = function()
        if not uploadconfig.announcement then
            print("CHANGELOG.md has no summary paragraph for " .. version)
            return 1
        end
        for _, target in ipairs({"check", "ctan", "upload --dry-run"}) do
            if not succeeds("l3build " .. target) then return 1 end
        end
        -- only what belongs to the package may be in the archive
        local zip = io.popen("unzip -Z1 " .. ctanpkg .. "-ctan.zip")
        for file in zip:lines() do
            local name = file:gsub("^" .. ctanpkg .. "/", "")
            if not (name == "" or name:match("^fancyqr[%w-]*%.%a+$") or name:match("^qr%-%a+%.%a+$")
                or name:match("^%u+%.md$") or name == "LICENSE") then
                print("Not part of the package: " .. file)
                return 1
            end
        end
        print("\n" .. version .. " is ready. Send it with: l3build upload")
        return 0
    end
}
