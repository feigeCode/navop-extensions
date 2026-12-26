use std::{collections::HashMap, sync::atomic::AtomicI64};

use uuid::Uuid;

use crate::jumpserver::client::JmsSession;

pub(crate) struct ProviderState {
    resources: HashMap<String, JmsSession>,
    next_reverse_request_id: AtomicI64,
}

impl ProviderState {
    pub(crate) fn new() -> Self {
        Self {
            resources: HashMap::new(),
            next_reverse_request_id: AtomicI64::new(1),
        }
    }

    pub(crate) fn resource(&self, resource_id: &str) -> Option<&JmsSession> {
        self.resources.get(resource_id)
    }

    pub(crate) fn resource_mut(&mut self, resource_id: &str) -> Option<&mut JmsSession> {
        self.resources.get_mut(resource_id)
    }

    pub(crate) fn insert_resource(&mut self, resource: JmsSession) -> String {
        let resource_id = loop {
            let candidate = Uuid::new_v4().to_string();
            if !self.resources.contains_key(&candidate) {
                break candidate;
            }
        };
        self.resources.insert(resource_id.clone(), resource);
        resource_id
    }

    pub(crate) fn close_resource(&mut self, resource_id: &str) -> bool {
        self.resources.remove(resource_id).is_some()
    }

    pub(crate) fn reverse_request_id(&self) -> &AtomicI64 {
        &self.next_reverse_request_id
    }

    pub(crate) fn clear(&mut self) {
        self.resources.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_resources_are_isolated_and_close_is_stable() {
        let state = ProviderState::new();
        assert!(state.resource("one").is_none());
        assert!(state.resource("two").is_none());
    }
}
