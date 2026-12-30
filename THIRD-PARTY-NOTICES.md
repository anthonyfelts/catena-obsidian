# Third-party notices

Catena itself is under the [MIT License](LICENSE). It includes or downloads the work of others, listed here.

## Included in the plugin

### foliate-js

EPUB reader, in `vendor/foliate-js`. https://github.com/johnfactotum/foliate-js

```
MIT License

Copyright (c) 2022 John Factotum

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### zip.js

Included with foliate-js. https://github.com/gildas-lormeau/zip.js

```
BSD 3-Clause License

Copyright (c) 2023, Gildas Lormeau

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### fflate

https://github.com/101arrowz/fflate

```
MIT License

Copyright (c) 2026 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Pyodide

Runs Python inside Obsidian; its JavaScript is built into `main.js`, unchanged. Mozilla Public License 2.0: https://www.mozilla.org/MPL/2.0/. Source code: https://github.com/pyodide/pyodide

## In this repository, but not in the plugin

### PDF.js

Included with foliate-js; Catena's build leaves it out. Copyright Mozilla Foundation, [Apache License 2.0](vendor/foliate-js/vendor/pdfjs/LICENSE). Its fonts and character maps have their own licenses in `standard_fonts/` and `cmaps/`. https://github.com/mozilla/pdf.js

## Downloaded when needed

These are not part of this repository's code. Catena downloads them from the addresses in `src/jobs/downloads.ts`, or through uv when *Python on this computer* is chosen.

- **Python** (Python Software Foundation License), from the Pyodide project or through uv: https://www.python.org
- **lxml** (BSD 3-Clause; includes libxml2 and libxslt, MIT): https://lxml.de
- **cssselect** (BSD 3-Clause): https://github.com/scrapy/cssselect
- **pypdf** (BSD 3-Clause), for the Anchor Bible Dictionary or through uv: https://github.com/py-pdf/pypdf
- **Berean Standard Bible**, public domain: https://berean.bible
- **Greek New Testament (TAGNT)** by STEP Bible, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): https://www.stepbible.org. Catena converts it to its own file format.
- **Abbott-Smith's Manual Greek Lexicon of the New Testament** (1922) as edited by STEPBible.org at Tyndale House Cambridge (TBESG), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): https://STEPBible.github.io/STEPBible-Data. Catena converts it to its own file format, keeps the entries for New Testament words, and adapts their layout and verse references.
- **Tyndale Open Bible Dictionary**, © 2023 Tyndale House Publishers, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/): http://www.tyndaleopenresources.com. Catena converts it to its own file format, adapts its layout and links, and leaves out the maps, pictures and text styles. The converted dictionary in a vault stays under CC BY-SA 4.0.
