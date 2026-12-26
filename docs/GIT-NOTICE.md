# Git — licence notice and source offer

The saved history of your project folders (the History tab) is stored with **Git**, which is free software released under the **GNU General Public License, version 2** (GPL-2.0). Git is Copyright © Linus Torvalds and the Git contributors.

LiOS Pi runs Git as a separate program. It does not link Git into LiOS Pi, and it does not change Git. The history is kept in a hidden folder named `.lios-history` inside each project folder; your own Git repositories are not read or changed by it.

- The full text of the GPL-2.0 is at <https://www.gnu.org/licenses/old-licenses/gpl-2.0.txt> and ships with Git as `COPYING`.
- **Source offer.** The source code of Git is available at no charge from <https://git.kernel.org/pub/scm/git/git.git>. For the copy of Git that comes with a LiOS Pi release, Limuria Intelligence LLP will send the corresponding source code on request for at least three years after that release, through the contact details on <https://limuria.si>.
- **The copy in this release** is Git 2.56.1, built from the unchanged source tarball <https://mirrors.edge.kernel.org/pub/software/scm/git/git-2.56.1.tar.xz> (SHA-256 `f0b0bf89264b9bd2e1c640363e7529643989da76281600473c50745cd34a607f`). It is built with `NO_GETTEXT NO_CURL NO_EXPAT NO_TCLTCK NO_PERL NO_PYTHON NO_OPENSSL NO_RUST RUNTIME_PREFIX` and nothing else changed; the exact recipe is `scripts/stage-git.mjs` and `engineering/git.lock.json` in the LiOS Pi source. The licence text that came with that source is shipped as `notices/GIT-COPYING`. A few small parts of Git carry the LGPL-2.1 or other permissive licences as stated in that source.
- Git comes with no warranty, to the extent the law allows (GPL-2.0 sections 11 and 12).

Nothing in this notice limits your rights under the GPL-2.0.
