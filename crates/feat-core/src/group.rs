//! Ephemeral call authority. A group has no journal or public namespace.
//! The host decides what each tool does. Only this table identifies its caller.
use crate::{Error, Result, invalid, now, validate};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct GroupLimits {
    pub max_members: u32,
    pub max_concurrent: u32,
    /// Upper bound per invitation, including calls that return errors.
    pub max_calls: u32,
    pub timeout_ms: u32,
    pub call_timeout_ms: u32,
}

impl Default for GroupLimits {
    fn default() -> Self {
        Self {
            max_members: 8,
            max_concurrent: 4,
            max_calls: 64,
            timeout_ms: 600_000,
            call_timeout_ms: 30_000,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Tool {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

pub struct Invitation {
    actor: String,
    tools: Vec<Tool>,
    remaining: u32,
}

impl Invitation {
    pub fn actor(&self) -> &str {
        &self.actor
    }
    pub fn tools(&self) -> &[Tool] {
        if self.remaining == 0 {
            &[]
        } else {
            &self.tools
        }
    }
    pub fn remaining(&self) -> u32 {
        self.remaining
    }
}

pub struct Group {
    limits: GroupLimits,
    deadline: i64,
    until: Instant,
    names: HashSet<String>,
    active: HashMap<String, Invitation>,
}

impl Group {
    pub fn new(limits: GroupLimits) -> Result<Self> {
        if !(1..=1024).contains(&limits.max_members)
            || !(1..=32).contains(&limits.max_concurrent)
            || limits.max_calls > 4096
            || !(1..=i32::MAX as u32).contains(&limits.timeout_ms)
            || !(1..=i32::MAX as u32).contains(&limits.call_timeout_ms)
        {
            return Err(invalid(
                "maxMembers 1–1024, maxConcurrent 1–32, maxCalls 0–4096, timeoutMs and callTimeoutMs 1–2147483647",
            ));
        }
        Ok(Self {
            deadline: now() + i64::from(limits.timeout_ms),
            until: Instant::now() + Duration::from_millis(limits.timeout_ms.into()),
            limits,
            names: HashSet::new(),
            active: HashMap::new(),
        })
    }

    pub fn deadline(&self) -> i64 {
        self.deadline
    }
    pub fn until(&self) -> Instant {
        self.until
    }
    pub fn call_deadline(&self) -> Instant {
        self.until
            .min(Instant::now() + Duration::from_millis(self.limits.call_timeout_ms.into()))
    }

    fn check(&self) -> Result<()> {
        if Instant::now() >= self.until || now() >= self.deadline {
            Err(Error::Expired)
        } else {
            Ok(())
        }
    }

    /// Snapshot a distinct catalog for this turn. Retired names stay reserved.
    pub fn invite(
        &mut self,
        actor: &str,
        tools: Vec<Tool>,
        max_calls: Option<u32>,
    ) -> Result<String> {
        self.check()?;
        validate(actor)?;
        if actor == "@host" {
            return Err(invalid("@host is reserved"));
        }
        if self.names.contains(actor) {
            return Err(Error::Duplicate);
        }
        if self.names.len() >= self.limits.max_members as usize {
            return Err(Error::Limit("maxMembers"));
        }
        if self.active.len() >= self.limits.max_concurrent as usize {
            return Err(Error::Limit("maxConcurrent"));
        }
        let remaining = max_calls.unwrap_or(self.limits.max_calls);
        if remaining > self.limits.max_calls {
            return Err(Error::Limit("maxCalls"));
        }
        let mut unique = HashSet::new();
        if tools.len() > 32
            || tools.iter().any(|tool| {
                tool.name.is_empty()
                    || tool.name.len() > 32
                    || !tool
                        .name
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'_')
                    || !unique.insert(&tool.name)
                    || tool.input_schema["type"] != "object"
            })
        {
            return Err(invalid("invalid, duplicate or oversized tool catalog"));
        }
        let token = crate::token()?;
        self.active.insert(
            token.clone(),
            Invitation {
                actor: actor.to_owned(),
                tools,
                remaining,
            },
        );
        self.names.insert(actor.to_owned());
        Ok(token)
    }

    pub fn member(&self, token: &str) -> Result<&Invitation> {
        self.check()?;
        self.active.get(token).ok_or(Error::Denied)
    }

    /// Authorize every call, including after a reconnect. Only the host has
    /// access to this method. Never use a caller-supplied actor for dispatch.
    pub fn authorize(&mut self, token: &str, tool: &str) -> Result<&str> {
        self.check()?;
        let entry = self.active.get_mut(token).ok_or(Error::Denied)?;
        if !entry.tools.iter().any(|t| t.name == tool) {
            return Err(Error::Denied);
        }
        entry.remaining = entry
            .remaining
            .checked_sub(1)
            .ok_or(Error::Limit("maxCalls"))?;
        Ok(&entry.actor)
    }

    pub fn revoke(&mut self, actor: &str) -> bool {
        let before = self.active.len();
        self.active.retain(|_, grant| grant.actor != actor);
        before != self.active.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tools() -> Vec<Tool> {
        vec![Tool {
            name: "claim".into(),
            description: "claim work".into(),
            input_schema: serde_json::json!({"type":"object"}),
        }]
    }

    #[test]
    fn identity_scope_lifetime_and_budgets_are_independent() {
        let mut g = Group::new(GroupLimits {
            max_members: 2,
            max_concurrent: 1,
            max_calls: 2,
            ..Default::default()
        })
        .unwrap();
        assert!(matches!(
            g.invite("a", tools(), Some(3)),
            Err(Error::Limit("maxCalls"))
        ));
        let key = g.invite("a", tools(), Some(1)).unwrap();
        assert!(matches!(
            g.invite("b", tools(), None),
            Err(Error::Limit("maxConcurrent"))
        ));
        assert!(matches!(g.authorize("a", "claim"), Err(Error::Denied)));
        assert!(matches!(g.authorize(&key, "post"), Err(Error::Denied)));
        assert_eq!(g.authorize(&key, "claim").unwrap(), "a");
        assert!(matches!(
            g.authorize(&key, "claim"),
            Err(Error::Limit("maxCalls"))
        ));
        assert!(g.revoke("a"));
        assert!(g.member(&key).is_err());
        assert!(matches!(
            g.invite("a", tools(), None),
            Err(Error::Duplicate)
        ));
        let next = g.invite("b", tools(), None).unwrap();
        assert!(matches!(g.authorize(&key, "claim"), Err(Error::Denied)));
        assert_eq!(g.authorize(&next, "claim").unwrap(), "b");
        g.revoke("b");
        assert!(matches!(
            g.invite("c", tools(), None),
            Err(Error::Limit("maxMembers"))
        ));
    }
}
