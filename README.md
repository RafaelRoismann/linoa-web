# Linoa web

Site e app web da Linoa, publicado em https://linoa.com.br pelo GitHub Pages.

- `/` página de apresentação
- `/app/` app no navegador: contagem de colônias, células, sementes e furos IPVL. A detecção roda no navegador (Web Worker); nenhuma imagem é enviada.
- `assets/detector.js` porta em JavaScript do detector clássico do app Mac (`Detector.swift`).

Site estático, sem build. Para testar: `python3 -m http.server` nesta pasta e abra http://localhost:8000.

Fontes Geist sob a licença OFL (`assets/fonts/OFL.txt`).
