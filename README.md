# GridScope (website version)

Power-quality event discovery from voltage waveforms using K-Means clustering.
This version is a plain static website: HTML, CSS and JavaScript only. There is no Python server and no Flask.
All the signal processing and the K-Means maths run in the visitor's browser, so uploaded files never leave their computer.

## Open it on your computer
Double-click `index.html`. It works straight from the folder, with no internet needed.

## Put it online with GitHub Pages (free)
1. Create a new repository on GitHub, for example `gridscope`.
2. Upload everything inside this folder (including `.nojekyll`) so that `index.html` is at the top level of the repository.
   On github.com choose Add file, then Upload files, drag the contents in and commit.
3. Open Settings, then Pages. Under Build and deployment choose Deploy from a branch, branch `main`, folder `/ (root)`, then Save.
4. After a minute your site is live at `https://YOUR-USERNAME.github.io/gridscope/`.

## Folder map
- `index.html`, `style.css`: the page.
- `js/app.js`: the interface. `js/engine.js`: the same logic the Flask routes had. `js/kmeans.js`: K-Means written from scratch (k-means++, restarts). `js/dsp.js`: FFT and the 13 waveform features. `js/signals.js`: the synthetic event generator. `js/mathutil.js`: PCA, silhouette, Davies-Bouldin, Calinski-Harabasz, ARI, NMI.
- `data/model.js`: the trained model (centroids, scaler, PCA). `data/dataset.js` and `data/gridscope_dataset.csv`: the 4,000-window dataset. `data/samples.js` and `samples/`: example files to upload.

The Python project (Flask app, notebook, report) is unchanged and still the reference. The JavaScript port reproduces its predictions and clustering metrics.
