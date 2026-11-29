# Boxmes — lối tắt chạy thực tế (core/README.md §24). Cần .env (cp .env.example .env).
.PHONY: up down logs ps dev dev-prod check check-dry admin-key master-key

up:            ## core + web bằng docker compose (volume giữ DB)
	docker compose up -d --build
	@echo "web: http://localhost:$${BOXMES_WEB_PORT:-3000}   core: http://localhost:$${BOXMES_CORE_PORT:-8080}/v1"

down:
	docker compose down

logs:
	docker compose logs -f --tail=100

ps:
	docker compose ps

dev:           ## không Docker: core (go) + web (next dev)
	scripts/dev.sh

dev-prod:      ## không Docker: web build standalone
	scripts/dev.sh --prod

check:         ## test thật mọi tài khoản sandbox (tạo + xoá 1 sandbox nhỏ mỗi tài khoản)
	@if docker compose ps --status running core >/dev/null 2>&1 && [ -n "$$(docker compose ps -q core 2>/dev/null)" ]; then \
	  docker compose exec core boxmes-core sandbox-check $(ARGS); \
	else core/scripts/sandbox-live-test.sh $(ARGS); fi

check-dry:     ## liệt kê tài khoản + các bước, không gọi provider
	$(MAKE) check ARGS="--dry-run $(ARGS)"

admin-key:
	@echo "bx_admin_$$(openssl rand -hex 24)"

master-key:
	@openssl rand -hex 32
