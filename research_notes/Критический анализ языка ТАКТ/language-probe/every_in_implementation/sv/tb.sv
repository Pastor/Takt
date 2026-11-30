module tb;
logic clk=0,rst_n=0; logic [7:0] time_ms=0; logic [7:0] t,o; logic is_done;
every_in_implementation dut(.clk(clk),.rst_n(rst_n),.en(1'b1),.time_ms(time_ms),.t(t),.o(o),.is_done(is_done));
always #5 clk=~clk;
initial begin
@(negedge clk); rst_n=1;
for(int i=0;i<20;i++) begin time_ms=i; @(posedge clk); #1 $display("%0d %0d %0d",i+1,t,o); @(negedge clk); end
$finish; end
endmodule
