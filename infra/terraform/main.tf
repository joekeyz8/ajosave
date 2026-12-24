# Terraform root configuration for infrastructure provisioning
# Issue #595: Add Terraform / IaC for infrastructure provisioning
#
# This root module wires together reusable child modules for:
#   - PostgreSQL (Supabase or AWS RDS)
#   - Redis (Upstash or AWS ElastiCache)
#   - Vercel project
#
# Usage:
#   terraform init
#   terraform plan  -var-file=environments/<env>.tfvars
#   terraform apply -var-file=environments/<env>.tfvars
#
# State is stored remotely (see backend.tf). Credentials are supplied via
# environment variables (TF_VAR_*) or a CI secret store — never committed.

terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    vercel = {
      source  = "vercel/vercel"
      version = "~> 1.0"
    }
    supabase = {
      source  = "supabase/supabase"
      version = "~> 1.0"
    }
    upstash = {
      source  = "upstash/upstash"
      version = "~> 1.0"
    }
  }
}

# ---------------------------------------------------------------------------
# Provider configuration
# ---------------------------------------------------------------------------

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = local.common_tags
  }
}

provider "vercel" {
  # Token is read from the VERCEL_API_TOKEN environment variable.
  team = var.vercel_team_id
}

provider "supabase" {
  # Access token is read from the SUPABASE_ACCESS_TOKEN environment variable.
}

provider "upstash" {
  # Email and API key are read from UPSTASH_EMAIL / UPSTASH_API_KEY.
}

# ---------------------------------------------------------------------------
# Locals
# ---------------------------------------------------------------------------

locals {
  name_prefix = "${var.project_name}-${var.environment}"

  common_tags = {
    Project     = var.project_name
    Environment = var.environment
    ManagedBy   = "terraform"
    Repository  = var.repository_url
  }
}

# ---------------------------------------------------------------------------
# PostgreSQL module (Supabase or RDS)
# ---------------------------------------------------------------------------

module "postgres" {
  source = "./modules/postgres"

  name_prefix = local.name_prefix
  environment = var.environment

  provider_type = var.postgres_provider_type # "supabase" | "rds"

  # Supabase-specific settings
  supabase_organization_id = var.supabase_organization_id
  supabase_region          = var.supabase_region
  supabase_instance_size   = var.supabase_instance_size

  # RDS-specific settings
  rds_instance_class        = var.rds_instance_class
  rds_allocated_storage     = var.rds_allocated_storage
  rds_engine_version        = var.rds_engine_version
  rds_subnet_ids            = var.rds_subnet_ids
  rds_security_group_ids    = var.rds_security_group_ids
  rds_backup_retention_days = var.rds_backup_retention_days
  rds_deletion_protection   = var.rds_deletion_protection

  tags = local.common_tags
}

# ---------------------------------------------------------------------------
# Redis module (Upstash or ElastiCache)
# ---------------------------------------------------------------------------

module "redis" {
  source = "./modules/redis"

  name_prefix = local.name_prefix
  environment = var.environment

  provider_type = var.redis_provider_type # "upstash" | "elasticache"

  # Upstash-specific settings
  upstash_region = var.upstash_region
  upstash_tier   = var.upstash_tier

  # ElastiCache-specific settings
  elasticache_node_type       = var.elasticache_node_type
  elasticache_num_cache_nodes = var.elasticache_num_cache_nodes
  elasticache_subnet_ids      = var.elasticache_subnet_ids
  elasticache_security_group_ids = var.elasticache_security_group_ids

  tags = local.common_tags
}

# ---------------------------------------------------------------------------
# Vercel project module
# ---------------------------------------------------------------------------

module "vercel_project" {
  source = "./modules/vercel-project"

  name_prefix = local.name_prefix
  environment = var.environment

  project_name   = var.vercel_project_name
  framework      = var.vercel_framework
  git_repository = var.vercel_git_repository
  root_directory = var.vercel_root_directory

  # Environment variables injected into the Vercel project. Database and Redis
  # connection strings are wired from the module outputs below.
  env_vars = merge(
    var.vercel_env_vars,
    {
      DATABASE_URL = module.postgres.connection_string
      REDIS_URL    = module.redis.connection_string
    }
  )

  tags = local.common_tags
}
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>