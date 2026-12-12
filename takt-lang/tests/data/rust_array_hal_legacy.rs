#[path="probe.rs"] mod generated;
use generated::*;
use std::rc::Rc;
use std::cell::RefCell;
struct Host { samples:[u8;2], values:Rc<RefCell<[u8;2]>> }
impl Hal for Host {
    fn read_u8(&mut self,port:InU8Port)->u8 {
        match port { InU8Port::Samples0=>self.samples[0], InU8Port::Samples1=>self.samples[1] }
    }
    fn write_u8(&mut self,port:OutU8Port,value:u8) {
        match port { OutU8Port::Values0=>self.values.borrow_mut()[0]=value, OutU8Port::Values1=>self.values.borrow_mut()[1]=value }
    }
}
fn main() {
    let values=Rc::new(RefCell::new([0,0]));
    let mut model=Probe::new(Host { samples:[3,9],values:values.clone() });
    model.init(); assert_eq!(*values.borrow(),[13,29]);
    model.tick(); assert_eq!(*values.borrow(),[13,3]);
    model.tick(); assert_eq!(*values.borrow(),[3,9]);
}
