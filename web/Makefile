# Jenn3D Web App Makefile

FRITZO_ORG_DIR ?= ../../fritzo.org/www/jenn3d

.PHONY: all install typecheck build test serve deploy clean

all: build

install:
	npm install

typecheck:
	./node_modules/.bin/tsc -p tsconfig.json --noEmit

build:
	mkdir -p dist
	./node_modules/.bin/esbuild src/main.ts --bundle --minify --sourcemap --format=esm --target=es2022 --outfile=dist/jenn3d.js
	cp src/index.html src/style.css favicon.ico social.png dist/

test:
	node test/math.test.ts

serve: build
	@echo "Serving http://localhost:8080"
	python3 -m http.server 8080 --directory dist

deploy: test typecheck build
	@if [ ! -d "$(FRITZO_ORG_DIR)" ]; then \
		echo "Error: $(FRITZO_ORG_DIR) not found"; exit 1; \
	fi
	@if [ -f "$(FRITZO_ORG_DIR)/index.html" ] && [ ! -f "$(FRITZO_ORG_DIR)/about.html" ]; then \
		echo "Archiving legacy index.html -> about.html"; \
		cp "$(FRITZO_ORG_DIR)/index.html" "$(FRITZO_ORG_DIR)/about.html"; \
	fi
	cp dist/index.html dist/style.css dist/jenn3d.js dist/jenn3d.js.map dist/favicon.ico dist/social.png "$(FRITZO_ORG_DIR)/"
	@echo "Deployed static bundle to $(FRITZO_ORG_DIR)/"

clean:
	rm -rf dist
