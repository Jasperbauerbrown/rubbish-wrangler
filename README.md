# Rubbish Wrangler – project site

Static site for the Rubbish Wrangler senior design project (CSU Mechanical Engineering, 2026).
It is built with Jekyll and served by GitHub Pages. Every push to `main` redeploys the site.

## Where things live

| To change… | Edit |
|---|---|
| Page text | `index.md`, `problem.md`, `design.md`, `electrical.md`, `testing.md`, `business.md`, `team.md` (Markdown) |
| Numbers in the widgets (stats, specs, timeline, test results, costs) | `_data/project.yml` |
| Top navigation | `_data/nav.yml` |
| Images | `assets/img/` (keep them under ~1600 px wide) |
| Look and feel | `assets/css/site.css` |
| Page shell (header, footer) | `_layouts/default.html` |
| Reusable widgets | `_includes/` |

Small text edits can be made right in GitHub's web editor (pencil icon on any file).

## Adding an image to a page

Put the file in `assets/img/`, then add this to the page:

```liquid
{% include figure.html src="my-image.jpg" caption="What it shows." %}
```

Add `class="pad"` for CAD renders and diagrams with white backgrounds.

## Local preview

```sh
bundle exec jekyll serve
# open http://localhost:4000/rubbish-wrangler/
```

## Incoming material

`_incoming/` is git-ignored. It is the drop folder for new renders, diagrams, BOMs and so on that are waiting to go into the site.
